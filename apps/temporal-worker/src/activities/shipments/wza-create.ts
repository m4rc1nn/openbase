import { ApplicationFailure } from "@temporalio/activity";
import {
  CoreIntegrationProvider,
  IntegrationStatus,
  IntegrationType,
  LabelFormat,
} from "@openbase/contracts";
import {
  AllegroApiError,
  AllegroMarketplaceAdapter,
  AllegroWzaCourierAdapter,
  extractAllegroPackageWaybills,
  isAllegroWzaShipmentUuid,
  type AllegroWzaAddressParty,
} from "@openbase/integration-allegro";
import {
  and,
  eq,
  inArray,
  integrations,
  shipmentCommands,
  shipments,
  type orders,
} from "@openbase/database";
import {
  IntegrationAuthorizationError,
  IntegrationError,
  isRecord,
  resolveEffectiveParentIntegrationId,
} from "@openbase/integrations-core";
import { type ActivityContext } from "../context";
import { withFreshIntegrationCredentials } from "../credentials";
import {
  filterValidAdditionalProperties,
  filterValidAdditionalServices,
  formatStreetWithNumber,
  isAllegroCommandAlreadyExistsError,
  resolveOptionCredentialsId,
  resolveOptionMethodId,
  resolveWzaSenderParty,
  toDeterministicUuid,
  toWzaPackageSpec,
} from "./helpers";
import type {
  CourierPackageInput,
  CourierShipmentResult,
  CreateCourierShipmentActivityInput,
} from "./types";

type OrderRow = typeof orders.$inferSelect;
type IntegrationRow = typeof integrations.$inferSelect;

export async function tryReuseExistingAllegroShipment(params: {
  db: NonNullable<ActivityContext["db"]>;
  vault: NonNullable<ActivityContext["vault"]>;
  registry: ActivityContext["registry"];
  order: OrderRow;
  orderIntegration: IntegrationRow | undefined;
  input: CreateCourierShipmentActivityInput;
  effectiveIdempotencyKey: string;
}): Promise<CourierShipmentResult | null> {
  const {
    db,
    vault,
    registry,
    order,
    orderIntegration,
    input,
    effectiveIdempotencyKey,
  } = params;

  const registeredMarketplace =
    typeof registry.getMarketplace === "function"
      ? registry.getMarketplace("ALLEGRO")
      : undefined;
  const allegroAdapter =
    registeredMarketplace instanceof AllegroMarketplaceAdapter
      ? registeredMarketplace
      : new AllegroMarketplaceAdapter();

  if (
    orderIntegration &&
    orderIntegration.status === IntegrationStatus.ACTIVE &&
    orderIntegration.provider.toUpperCase() === "ALLEGRO"
  ) {
    try {
      const existingResult = await withFreshIntegrationCredentials(
        db,
        vault,
        orderIntegration,
        async (freshAllegroCreds): Promise<CourierShipmentResult | null> => {
          const existingAllegroShipments =
            await allegroAdapter.getExistingOrderShipments(
              freshAllegroCreds,
              order.externalOrderId,
            );
          const firstExisting = existingAllegroShipments.find(
            (s) => s.waybill.trim().length > 0,
          );

          if (!firstExisting) {
            return null;
          }

          const externalShipmentId =
            firstExisting.id?.trim() || firstExisting.waybill.trim();
          if (!isAllegroWzaShipmentUuid(externalShipmentId)) {
            const existingWzaCommands = await db
              .select({
                status: shipmentCommands.status,
                externalShipmentId: shipmentCommands.externalShipmentId,
              })
              .from(shipmentCommands)
              .where(
                and(
                  eq(shipmentCommands.accountId, order.accountId),
                  eq(shipmentCommands.orderId, order.id),
                  inArray(shipmentCommands.status, ["IN_PROGRESS", "SUCCESS"]),
                ),
              )
              .limit(5);
            if (
              existingWzaCommands.some(
                (cmd) =>
                  cmd.status === "IN_PROGRESS" ||
                  (cmd.externalShipmentId &&
                    isAllegroWzaShipmentUuid(cmd.externalShipmentId)),
              )
            ) {
              return null;
            }
          }

          const carrier =
            firstExisting.carrierName?.trim() ||
            firstExisting.carrierId?.trim() ||
            "ALLEGRO";
          const [inserted] = await db
            .insert(shipments)
            .values({
              accountId: order.accountId,
              orderId: order.id,
              integrationId: orderIntegration.id,
              idempotencyKey: effectiveIdempotencyKey,
              carrier,
              externalShipmentId,
              trackingNumber: firstExisting.waybill,
              trackingUrl: null,
              status: "CREATED",
              labelFormat: null,
              metadata: { source: "ALLEGRO_EXISTING" },
            })
            .returning({ id: shipments.id });

          return {
            shipmentRecordId: inserted?.id ?? externalShipmentId,
            shipmentId: externalShipmentId,
            trackingNumber: firstExisting.waybill,
            trackingUrl: "",
            carrier,
            labelFormat: null,
            source: "ALLEGRO_EXISTING",
            createdByOperation: false,
            createdShipmentIds: [],
          };
        },
      );
      if (existingResult) {
        return existingResult;
      }
    } catch (err: unknown) {
      const isAllegroAuthError =
        err instanceof IntegrationAuthorizationError ||
        (err instanceof ApplicationFailure &&
          (err.type === "IntegrationAuthorizationError" ||
            err.type === "AllegroAuthorizationError"));
      if (isAllegroAuthError) {
        if (!input.courierIntegrationId) {
          throw ApplicationFailure.nonRetryable(
            "Allegro integration lacks 'allegro:api:shipments:read' / 'allegro:api:shipments:write' OAuth scopes. Re-authorize Allegro or select a direct courier connector.",
            "AllegroShipmentScopeError",
          );
        }
      } else if (err instanceof ApplicationFailure) {
        throw err;
      } else if (!input.courierIntegrationId) {
        throw err;
      }
    }
  }

  return null;
}

export async function createWzaShipment(params: {
  db: NonNullable<ActivityContext["db"]>;
  vault: NonNullable<ActivityContext["vault"]>;
  registry: ActivityContext["registry"];
  order: OrderRow;
  wzaIntegration: IntegrationRow;
  input: CreateCourierShipmentActivityInput;
  effectiveIdempotencyKey: string;
}): Promise<CourierShipmentResult> {
  const {
    db,
    vault,
    registry,
    order,
    wzaIntegration,
    input,
    effectiveIdempotencyKey,
  } = params;

  const wzaConfig = isRecord(wzaIntegration.config)
    ? wzaIntegration.config
    : {};
  const linkedId = resolveEffectiveParentIntegrationId(wzaIntegration) ?? "";

  if (!linkedId) {
    throw ApplicationFailure.nonRetryable(
      `ALLEGRO_WZA integration '${wzaIntegration.id}' is missing parentIntegrationId.`,
      "InvalidWzaLinkError",
    );
  }

  if (linkedId !== order.integrationId) {
    throw ApplicationFailure.nonRetryable(
      `ALLEGRO_WZA integration '${wzaIntegration.id}' is linked to marketplace '${linkedId}', not order marketplace '${order.integrationId}'.`,
      "CourierAccountMismatchError",
    );
  }

  const [linkedMarketplace] = await db
    .select()
    .from(integrations)
    .where(
      and(
        eq(integrations.id, linkedId),
        eq(integrations.accountId, order.accountId),
        eq(integrations.type, IntegrationType.MARKETPLACE),
        eq(integrations.provider, CoreIntegrationProvider.ALLEGRO),
        eq(integrations.status, IntegrationStatus.ACTIVE),
      ),
    )
    .limit(1);

  if (!linkedMarketplace) {
    throw ApplicationFailure.nonRetryable(
      `Linked active ALLEGRO marketplace integration '${linkedId}' was not found for account '${order.accountId}'.`,
      "InvalidWzaLinkError",
    );
  }

  const registeredWza = registry.getCourier(
    CoreIntegrationProvider.ALLEGRO_WZA,
  );
  const wzaAdapter =
    registeredWza instanceof AllegroWzaCourierAdapter
      ? registeredWza
      : new AllegroWzaCourierAdapter();

  const normalizedPackages: readonly CourierPackageInput[] =
    input.packages && input.packages.length > 0
      ? input.packages
      : [input.dimensions];

  if (normalizedPackages.length > 10) {
    throw ApplicationFailure.nonRetryable(
      "Allegro WzA supports at most 10 packages per dispatch.",
      "TooManyPackagesError",
    );
  }

  try {
    return await withFreshIntegrationCredentials(
      db,
      vault,
      linkedMarketplace,
      async (freshAllegroCreds): Promise<CourierShipmentResult> => {
        const proposals = await wzaAdapter.getDeliveryProposals(
          freshAllegroCreds,
          order.externalOrderId,
        );
        const suggested = proposals.suggestedInput;
        const options = proposals.deliveryOptions ?? [];
        const configuredCredsId =
          typeof wzaConfig["wzaCredentialsId"] === "string"
            ? wzaConfig["wzaCredentialsId"].trim()
            : undefined;
        const suggestedMethodId = suggested?.deliveryMethodId?.trim() || "";

        const matchedOption =
          (suggestedMethodId && configuredCredsId
            ? options.find(
                (opt) =>
                  resolveOptionMethodId(opt) === suggestedMethodId &&
                  resolveOptionCredentialsId(opt) === configuredCredsId,
              )
            : undefined) ??
          (suggestedMethodId
            ? options.find(
                (opt) => resolveOptionMethodId(opt) === suggestedMethodId,
              )
            : undefined) ??
          options[0];

        const resolvedMethodId =
          (matchedOption ? resolveOptionMethodId(matchedOption) : null) ??
          (suggestedMethodId || undefined);
        const resolvedCredsId =
          configuredCredsId ??
          (matchedOption ? resolveOptionCredentialsId(matchedOption) : null) ??
          suggested?.credentialsId ??
          null;

        // COD strictly from suggestedInput.cashOnDelivery (never order.totalGross)
        const suggestedCod = suggested?.cashOnDelivery;
        const codAmountNum =
          suggestedCod &&
          suggestedCod.amount !== null &&
          suggestedCod.amount !== undefined
            ? Number.parseFloat(String(suggestedCod.amount))
            : 0;
        const hasCod = Number.isFinite(codAmountNum) && codAmountNum > 0;
        const codCurrency = suggestedCod?.currency?.trim() || "PLN";

        let cashOnDeliveryPayload:
          | {
              readonly amount: string;
              readonly currency: string;
              readonly iban?: string;
              readonly ownerName?: string;
            }
          | undefined;
        let insurancePayload:
          | {
              readonly amount: string;
              readonly currency: string;
            }
          | undefined;

        if (hasCod) {
          const codLimitRaw = matchedOption?.cashOnDelivery?.limit?.amount;
          const codLimitNum =
            codLimitRaw !== null && codLimitRaw !== undefined
              ? Number.parseFloat(String(codLimitRaw))
              : Number.POSITIVE_INFINITY;
          if (Number.isFinite(codLimitNum) && codAmountNum > codLimitNum) {
            throw ApplicationFailure.nonRetryable(
              `COD amount ${codAmountNum.toFixed(2)} ${codCurrency} exceeds delivery option limit (${codLimitNum.toFixed(2)}).`,
              "InvalidCodAmountError",
            );
          }

          const codIban =
            typeof wzaConfig["codIban"] === "string"
              ? wzaConfig["codIban"].replace(/\s+/g, "").toUpperCase()
              : "";
          const codOwnerName =
            typeof wzaConfig["codOwnerName"] === "string"
              ? wzaConfig["codOwnerName"].trim()
              : "";
          const forceRequireIban =
            matchedOption?.cashOnDelivery?.forceRequireIban === true;

          if (forceRequireIban && codIban.length === 0) {
            throw ApplicationFailure.nonRetryable(
              "Selected Allegro WzA delivery option requires codIban configured on the ALLEGRO_WZA integration.",
              "InvalidCodAmountError",
            );
          }

          const suggestedInsNum =
            suggested?.insurance?.amount !== null &&
            suggested?.insurance?.amount !== undefined
              ? Number.parseFloat(String(suggested.insurance.amount))
              : 0;
          const insAmountNum = Math.max(
            codAmountNum,
            Number.isFinite(suggestedInsNum) ? suggestedInsNum : 0,
          );
          const insLimitRaw = matchedOption?.insurance?.limit?.amount;
          const insLimitNum =
            insLimitRaw !== null && insLimitRaw !== undefined
              ? Number.parseFloat(String(insLimitRaw))
              : Number.POSITIVE_INFINITY;
          if (Number.isFinite(insLimitNum) && insAmountNum > insLimitNum) {
            throw ApplicationFailure.nonRetryable(
              `Insurance amount ${insAmountNum.toFixed(2)} exceeds delivery option limit (${insLimitNum.toFixed(2)}).`,
              "InvalidCodAmountError",
            );
          }

          cashOnDeliveryPayload = {
            amount: codAmountNum.toFixed(2),
            currency: codCurrency,
            ...(codIban ? { iban: codIban } : {}),
            ...(codOwnerName ? { ownerName: codOwnerName } : {}),
          };
          insurancePayload = {
            amount: insAmountNum.toFixed(2),
            currency: suggested?.insurance?.currency?.trim() || codCurrency,
          };
        } else if (
          suggested?.insurance?.amount !== null &&
          suggested?.insurance?.amount !== undefined
        ) {
          const insNum = Number.parseFloat(String(suggested.insurance.amount));
          if (Number.isFinite(insNum) && insNum > 0) {
            insurancePayload = {
              amount: insNum.toFixed(2),
              currency: suggested.insurance.currency?.trim() || "PLN",
            };
          }
        }

        const additionalServices = filterValidAdditionalServices(
          wzaConfig["defaultAdditionalServices"],
          suggested?.additionalServices,
          matchedOption,
        );
        const additionalProperties = filterValidAdditionalProperties(
          wzaConfig["defaultAdditionalProperties"],
          suggested?.additionalProperties,
          matchedOption,
        );

        const senderParty = resolveWzaSenderParty(wzaConfig, suggested?.sender);
        const receiverEmail =
          order.deliveryAddress.email?.trim() || order.customerEmail?.trim();
        if (!receiverEmail) {
          throw ApplicationFailure.nonRetryable(
            `Allegro WzA shipment for order '${order.id}' requires a receiver email address.`,
            "MissingReceiverContactError",
          );
        }
        const receiverPhone =
          order.deliveryAddress.phoneNumber?.trim() ||
          order.customerPhone?.trim();
        if (!receiverPhone) {
          throw ApplicationFailure.nonRetryable(
            `Allegro WzA shipment for order '${order.id}' requires a receiver phone number.`,
            "MissingReceiverContactError",
          );
        }
        const receiverParty: AllegroWzaAddressParty = {
          name: order.deliveryAddress.name,
          ...(order.deliveryAddress.company
            ? { company: order.deliveryAddress.company }
            : {}),
          street: formatStreetWithNumber(order.deliveryAddress),
          postalCode: order.deliveryAddress.postalCode,
          city: order.deliveryAddress.city,
          countryCode: order.deliveryAddress.countryCode,
          email: receiverEmail,
          phone: receiverPhone,
          ...(order.pickupPointId ? { point: order.pickupPointId } : {}),
        };

        const rawTemplate =
          typeof wzaConfig["textOnLabelTemplate"] === "string"
            ? wzaConfig["textOnLabelTemplate"].trim()
            : "";
        const defaultTextOnLabel = rawTemplate
          ? rawTemplate.replace(/\{\{orderNumber\}\}/g, order.externalOrderId)
          : undefined;

        const carrierId = matchedOption?.carrierId?.trim().toUpperCase() || "";
        const isDpdMultiPackage =
          carrierId === "DPD" || normalizedPackages.length === 1;
        const commandGroups: readonly (readonly CourierPackageInput[])[] =
          isDpdMultiPackage
            ? [normalizedPackages]
            : normalizedPackages.map((pkg) => [pkg]);

        const createdShipmentIds: string[] = [];
        const extractedPackages: Array<{
          readonly packageIndex: number;
          readonly carrierId: string | null;
          readonly carrierWaybill: string | null;
          readonly shipmentId: string;
        }> = [];
        let resolvedCarrierName = carrierId || "ALLEGRO_WZA";

        for (
          let groupIndex = 0;
          groupIndex < commandGroups.length;
          groupIndex += 1
        ) {
          const groupPackages = commandGroups[groupIndex] ?? [];
          let activeCommandKey = effectiveIdempotencyKey;
          let activeCommandId = toDeterministicUuid(
            `${activeCommandKey}:pkg:${groupIndex}`,
          );
          let cmdRow: typeof shipmentCommands.$inferSelect | undefined;

          for (let attemptIdx = 0; attemptIdx < 50; attemptIdx += 1) {
            activeCommandKey =
              attemptIdx === 0
                ? effectiveIdempotencyKey
                : `${effectiveIdempotencyKey}:attempt:${attemptIdx}`;
            activeCommandId = toDeterministicUuid(
              `${activeCommandKey}:pkg:${groupIndex}`,
            );

            const [foundCmd] = await db
              .select()
              .from(shipmentCommands)
              .where(
                and(
                  eq(shipmentCommands.accountId, order.accountId),
                  eq(shipmentCommands.dispatchIdempotencyKey, activeCommandKey),
                  eq(shipmentCommands.packageIndex, groupIndex),
                ),
              )
              .limit(1);

            if (!foundCmd) {
              cmdRow = undefined;
              break;
            }

            if (
              foundCmd.status !== "ERROR" &&
              foundCmd.status !== "CANCELLED"
            ) {
              cmdRow = foundCmd;
              break;
            }
          }

          if (!cmdRow) {
            const [insertedCmd] = await db
              .insert(shipmentCommands)
              .values({
                accountId: order.accountId,
                orderId: order.id,
                integrationId: wzaIntegration.id,
                dispatchIdempotencyKey: activeCommandKey,
                packageIndex: groupIndex,
                commandId: activeCommandId,
                status: "PENDING",
              })
              .onConflictDoNothing()
              .returning();

            if (insertedCmd) {
              cmdRow = insertedCmd;
            } else {
              const [raced] = await db
                .select()
                .from(shipmentCommands)
                .where(
                  and(
                    eq(shipmentCommands.accountId, order.accountId),
                    eq(
                      shipmentCommands.dispatchIdempotencyKey,
                      activeCommandKey,
                    ),
                    eq(shipmentCommands.packageIndex, groupIndex),
                  ),
                )
                .limit(1);
              cmdRow = raced;
            }
          }

          if (
            cmdRow &&
            cmdRow.status === "SUCCESS" &&
            cmdRow.externalShipmentId
          ) {
            createdShipmentIds.push(cmdRow.externalShipmentId);
            if (cmdRow.carrierId) {
              resolvedCarrierName = cmdRow.carrierId;
            }
            const savedTracking = Array.isArray(cmdRow.trackingNumbers)
              ? cmdRow.trackingNumbers
              : [];
            for (let idx = 0; idx < groupPackages.length; idx += 1) {
              extractedPackages.push({
                packageIndex: extractedPackages.length,
                carrierId: cmdRow.carrierId ?? null,
                carrierWaybill: savedTracking[idx] ?? null,
                shipmentId: cmdRow.externalShipmentId,
              });
            }
            continue;
          }

          let commandStatus;
          const isResumingInProgress = cmdRow?.status === "IN_PROGRESS";
          let commandAccepted = isResumingInProgress;
          const commandIdToPoll =
            isResumingInProgress && cmdRow ? cmdRow.commandId : activeCommandId;

          try {
            if (isResumingInProgress && cmdRow) {
              commandStatus = await wzaAdapter.getCreateShipmentCommandStatus(
                freshAllegroCreds,
                commandIdToPoll,
              );
            } else {
              await db
                .update(shipmentCommands)
                .set({
                  status: "IN_PROGRESS",
                  errorMessage: null,
                  updatedAt: new Date(),
                })
                .where(
                  and(
                    eq(shipmentCommands.accountId, order.accountId),
                    eq(shipmentCommands.commandId, commandIdToPoll),
                  ),
                );

              try {
                commandStatus = await wzaAdapter.createWzaShipmentCommand(
                  freshAllegroCreds,
                  {
                    commandId: commandIdToPoll,
                    ...(resolvedMethodId
                      ? { deliveryMethodId: resolvedMethodId }
                      : {}),
                    credentialsId: resolvedCredsId,
                    sender: senderParty,
                    receiver: receiverParty,
                    referenceNumber:
                      commandGroups.length > 1
                        ? `${order.externalOrderId}-${groupIndex + 1}`
                        : order.externalOrderId,
                    packages: groupPackages.map((pkg) =>
                      toWzaPackageSpec(pkg, defaultTextOnLabel),
                    ),
                    ...(additionalServices.length > 0
                      ? { additionalServices }
                      : {}),
                    ...(Object.keys(additionalProperties).length > 0
                      ? { additionalProperties }
                      : {}),
                    ...(cashOnDeliveryPayload
                      ? { cashOnDelivery: cashOnDeliveryPayload }
                      : {}),
                    ...(insurancePayload
                      ? { insurance: insurancePayload }
                      : {}),
                    labelFormat: "PDF",
                  },
                );
                commandAccepted = true;
              } catch (postErr) {
                if (isAllegroCommandAlreadyExistsError(postErr)) {
                  commandAccepted = true;
                  commandStatus =
                    await wzaAdapter.getCreateShipmentCommandStatus(
                      freshAllegroCreds,
                      commandIdToPoll,
                    );
                } else {
                  throw postErr;
                }
              }
            }

            for (
              let attempt = 0;
              attempt < 15 &&
              (!commandStatus.status || commandStatus.status === "IN_PROGRESS");
              attempt += 1
            ) {
              await new Promise((resolve) => setTimeout(resolve, 1000));
              commandStatus = await wzaAdapter.getCreateShipmentCommandStatus(
                freshAllegroCreds,
                commandIdToPoll,
              );
            }
          } catch (wzaErr) {
            const errMsg =
              wzaErr instanceof Error ? wzaErr.message : String(wzaErr);
            const isDeterministicClientError =
              wzaErr instanceof IntegrationError &&
              (wzaErr.status === 400 ||
                wzaErr.status === 404 ||
                wzaErr.status === 422);

            if (isDeterministicClientError) {
              await db
                .update(shipmentCommands)
                .set({
                  status: "ERROR",
                  errorMessage: errMsg.slice(0, 500),
                  updatedAt: new Date(),
                })
                .where(
                  and(
                    eq(shipmentCommands.accountId, order.accountId),
                    eq(shipmentCommands.commandId, commandIdToPoll),
                  ),
                );
            } else if (!commandAccepted) {
              await db
                .update(shipmentCommands)
                .set({
                  status: "PENDING",
                  errorMessage: errMsg.slice(0, 500),
                  updatedAt: new Date(),
                })
                .where(
                  and(
                    eq(shipmentCommands.accountId, order.accountId),
                    eq(shipmentCommands.commandId, commandIdToPoll),
                  ),
                );
            }

            if (isDeterministicClientError) {
              throw ApplicationFailure.nonRetryable(
                errMsg,
                "AllegroWzaClientError",
              );
            }
            throw wzaErr;
          }

          if (commandStatus.status === "ERROR") {
            const firstErr = commandStatus.errors?.[0];
            const errMsg =
              firstErr?.message ??
              firstErr?.details ??
              "Allegro WzA rejected shipment creation.";
            await db
              .update(shipmentCommands)
              .set({
                status: "ERROR",
                errorMessage: errMsg.slice(0, 500),
                updatedAt: new Date(),
              })
              .where(
                and(
                  eq(shipmentCommands.accountId, order.accountId),
                  eq(shipmentCommands.commandId, commandIdToPoll),
                ),
              );
            throw ApplicationFailure.nonRetryable(
              errMsg,
              "AllegroWzaClientError",
            );
          }

          if (!commandStatus.shipmentId) {
            await db
              .update(shipmentCommands)
              .set({
                status: "IN_PROGRESS",
                updatedAt: new Date(),
              })
              .where(
                and(
                  eq(shipmentCommands.accountId, order.accountId),
                  eq(shipmentCommands.commandId, commandIdToPoll),
                ),
              );
            throw new AllegroApiError(
              "createWzaShipmentCommand",
              503,
              "Service Unavailable",
              "Allegro WzA shipment command is still IN_PROGRESS; retrying status poll.",
            );
          }

          const details = await wzaAdapter.getShipmentDetails(
            freshAllegroCreds,
            commandStatus.shipmentId,
          );
          const extracted = extractAllegroPackageWaybills(details);
          const detailsCarrier =
            extracted.find((e) => e.carrierId)?.carrierId ??
            details.carrier?.trim() ??
            (carrierId || "ALLEGRO_WZA");
          resolvedCarrierName = detailsCarrier;

          const trackingList = extracted
            .map((e) => e.carrierWaybill)
            .filter((w): w is string => Boolean(w));

          await db
            .update(shipmentCommands)
            .set({
              status: "SUCCESS",
              externalShipmentId: commandStatus.shipmentId,
              carrierId: detailsCarrier,
              trackingNumbers: trackingList,
              errorMessage: null,
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(shipmentCommands.accountId, order.accountId),
                eq(shipmentCommands.commandId, commandIdToPoll),
              ),
            );

          createdShipmentIds.push(commandStatus.shipmentId);
          for (const pkgInfo of extracted) {
            extractedPackages.push({
              packageIndex: extractedPackages.length,
              carrierId: pkgInfo.carrierId ?? detailsCarrier,
              carrierWaybill: pkgInfo.carrierWaybill,
              shipmentId: commandStatus.shipmentId,
            });
          }
        }

        const primaryShipmentId = createdShipmentIds[0] ?? "";
        const primaryWaybill =
          extractedPackages.find((p) => p.carrierWaybill)?.carrierWaybill ??
          "PENDING";

        const [inserted] = await db
          .insert(shipments)
          .values({
            accountId: order.accountId,
            orderId: order.id,
            integrationId: wzaIntegration.id,
            idempotencyKey: effectiveIdempotencyKey,
            carrier: resolvedCarrierName,
            externalShipmentId: primaryShipmentId,
            trackingNumber: primaryWaybill,
            trackingUrl: null,
            status: "CREATED",
            labelFormat: LabelFormat.PDF,
            metadata: {
              source: "ALLEGRO_WZA",
              wzaIntegrationId: wzaIntegration.id,
              linkedMarketplaceIntegrationId: linkedMarketplace.id,
              createdShipmentIds,
              packages: extractedPackages,
            },
          })
          .returning({ id: shipments.id });

        return {
          shipmentRecordId: inserted?.id ?? primaryShipmentId,
          shipmentId: primaryShipmentId,
          trackingNumber: primaryWaybill,
          trackingUrl: "",
          carrier: resolvedCarrierName,
          labelFormat: LabelFormat.PDF,
          source: "ALLEGRO_WZA",
          createdByOperation: true,
          createdShipmentIds,
        };
      },
    );
  } catch (err: unknown) {
    if (err instanceof IntegrationAuthorizationError) {
      throw ApplicationFailure.nonRetryable(
        "Linked Allegro integration lacks 'allegro:api:shipments:read' / 'allegro:api:shipments:write' OAuth scopes. Re-authorize Allegro.",
        "AllegroShipmentScopeError",
      );
    }
    throw err;
  }
}

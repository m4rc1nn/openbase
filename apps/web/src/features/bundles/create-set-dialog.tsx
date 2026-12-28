"use client";

import { useRef, useState, type FormEvent } from "react";
import { Layers } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  ProductVariantKind,
  type MarketplaceOfferSummary,
} from "@openbase/contracts";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import { useToast } from "@/components/openbase/toast-provider";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useCreateProductMutation } from "@/hooks/use-catalog-queries";
import { parseDecimalInput } from "@/lib/formatters";
import { generateSetSkuFromName } from "@/lib/sku-generator";
import {
  BundleComponentsEditor,
  type BundleComponentDraft,
} from "./bundle-components-editor";
import { useCreateSetFromOfferMutation } from "./use-bundles-queries";

export { generateSetSkuFromName };

export interface CreateSetDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly offer?: MarketplaceOfferSummary | null;
  readonly onCreated?: (createdProductId?: string) => void;
}

function CreateSetDialogBody({
  offer,
  onClose,
  onCreated,
}: {
  readonly offer?: MarketplaceOfferSummary | null;
  readonly onClose: () => void;
  readonly onCreated?: (createdProductId?: string) => void;
}) {
  const t = useTranslations("bundles");
  const tCommon = useTranslations("common");
  const toast = useToast();
  const createProductMutation = useCreateProductMutation();
  const createFromOfferMutation = useCreateSetFromOfferMutation();

  const [name, setName] = useState(offer?.name ?? "");
  const [sku, setSku] = useState(
    offer?.externalSku?.trim() || (offer ? `SET-${offer.externalOfferId}` : ""),
  );
  const [skuManuallyEdited, setSkuManuallyEdited] = useState(() =>
    Boolean(offer),
  );
  const [priceGross, setPriceGross] = useState(offer?.priceGross ?? "0.00");
  const [currency, setCurrency] = useState(offer?.currency ?? "PLN");
  const [syncStockEnabled, setSyncStockEnabled] = useState(true);
  const [components, setComponents] = useState<readonly BundleComponentDraft[]>(
    [],
  );
  const [formError, setFormError] = useState<string | null>(null);
  const componentsSectionRef = useRef<HTMLDivElement | null>(null);

  const isPending =
    createProductMutation.isPending || createFromOfferMutation.isPending;
  const mutationError =
    createProductMutation.error ?? createFromOfferMutation.error;

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedName = name.trim();
    const trimmedSku = sku.trim();
    const parsedPrice = parseDecimalInput(priceGross);

    if (!trimmedName || !trimmedSku) {
      setFormError(t("nameAndSkuRequired"));
      return;
    }
    if (parsedPrice === null || parsedPrice < 0) {
      setFormError(t("invalidPrice"));
      return;
    }
    if (components.length === 0) {
      setFormError(t("atLeastOneComponentError"));
      componentsSectionRef.current?.scrollIntoView?.({
        behavior: "smooth",
        block: "nearest",
      });
      return;
    }
    setFormError(null);

    const payloadComponents = components.map((c) => ({
      componentVariantId: c.componentVariantId,
      quantity: c.quantity,
    }));

    if (offer) {
      createFromOfferMutation.mutate(
        {
          offerId: offer.id,
          name: trimmedName,
          sku: trimmedSku,
          priceGross: parsedPrice,
          currency: currency.trim().toUpperCase() || "PLN",
          imageUrl: offer.imageUrl ?? null,
          syncStockEnabled,
          components: payloadComponents,
        },
        {
          onSuccess: (created) => {
            toast.success(
              t("createdFromOfferTitle"),
              syncStockEnabled
                ? t("createdFromOfferDescription")
                : t("createdFromOfferDescriptionNoSync"),
            );
            onCreated?.(created.product.id);
            onClose();
          },
        },
      );
      return;
    }

    createProductMutation.mutate(
      {
        name: trimmedName,
        variants: [
          {
            kind: ProductVariantKind.BUNDLE,
            name: trimmedName,
            sku: trimmedSku,
            priceGross: parsedPrice,
            currency: currency.trim().toUpperCase() || "PLN",
            bundleComponents: payloadComponents,
          },
        ],
      },
      {
        onSuccess: (created) => {
          toast.success(t("createdTitle"), t("createdDescription"));
          onCreated?.(created.id);
          onClose();
        },
      },
    );
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="flex min-h-0 flex-1 flex-col overflow-hidden"
    >
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          <Layers aria-hidden="true" className="size-4" />
          <span>
            {offer ? t("createFromOfferHeading") : t("createSetHeading")}
          </span>
        </DialogTitle>
        <DialogDescription>
          {offer
            ? t("createFromOfferSubtitle", { offerId: offer.externalOfferId })
            : t("createSetSubtitle")}
        </DialogDescription>
      </DialogHeader>

      <DialogBody className="space-y-5">
        {mutationError ? (
          <ProblemAlert title={t("createErrorTitle")} error={mutationError} />
        ) : null}

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1 sm:col-span-2">
            <label
              htmlFor="set-name"
              className="text-xs font-medium text-foreground"
            >
              {t("fieldName")}
            </label>
            <Input
              id="set-name"
              value={name}
              onChange={(e) => {
                const nextName = e.target.value;
                setName(nextName);
                if (!skuManuallyEdited) {
                  setSku(generateSetSkuFromName(nextName));
                }
              }}
              placeholder={t("fieldNamePlaceholder")}
              required
            />
          </div>

          <div className="space-y-1">
            <label
              htmlFor="set-sku"
              className="text-xs font-medium text-foreground"
            >
              {t("fieldSku")}
            </label>
            <Input
              id="set-sku"
              value={sku}
              onChange={(e) => {
                const nextSku = e.target.value;
                setSku(nextSku);
                setSkuManuallyEdited(nextSku.trim().length > 0);
              }}
              placeholder="SET-001"
              className="font-mono"
              required
            />
          </div>

          <div className="grid grid-cols-[minmax(0,1fr)_5.5rem] gap-2">
            <div className="space-y-1">
              <label
                htmlFor="set-price"
                className="text-xs font-medium text-foreground"
              >
                {t("fieldPrice")}
              </label>
              <Input
                id="set-price"
                type="text"
                inputMode="decimal"
                value={priceGross}
                onChange={(e) => setPriceGross(e.target.value)}
                className="tabular-nums"
                required
              />
            </div>
            <div className="space-y-1">
              <label
                htmlFor="set-currency"
                className="text-xs font-medium text-foreground"
              >
                {t("fieldCurrency")}
              </label>
              <Input
                id="set-currency"
                value={currency}
                maxLength={3}
                onChange={(e) => setCurrency(e.target.value.toUpperCase())}
                className="font-mono uppercase"
                required
              />
            </div>
          </div>
        </div>

        {offer ? (
          <label className="flex items-center gap-2 text-xs text-foreground">
            <Checkbox
              checked={syncStockEnabled}
              onCheckedChange={(checked) =>
                setSyncStockEnabled(Boolean(checked))
              }
            />
            <span>{t("syncStockCheckbox")}</span>
          </label>
        ) : null}

        <div ref={componentsSectionRef} className="space-y-2">
          <p className="text-xs font-medium text-foreground">
            {t("editorHeading")}
          </p>
          <BundleComponentsEditor
            value={components}
            onChange={(next) => {
              setComponents(next);
              if (next.length > 0 && formError) {
                setFormError(null);
              }
            }}
            errorText={formError}
            collapsibleSearch
          />
        </div>
      </DialogBody>

      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          onClick={onClose}
          disabled={isPending}
        >
          {tCommon("cancel")}
        </Button>
        <Button type="submit" disabled={isPending}>
          {offer ? t("createAndPairAction") : t("createSetAction")}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function CreateSetDialog({
  open,
  onOpenChange,
  offer,
  onCreated,
}: CreateSetDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent layout="sticky" className="max-h-[90dvh] sm:max-w-2xl">
        {open ? (
          <CreateSetDialogBody
            key={offer?.id ?? "new-set"}
            offer={offer}
            onClose={() => onOpenChange(false)}
            onCreated={onCreated}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

import type { AuthContext } from "@openbase/authorization";
import type {
  CreateDeliveryRequest,
  DeliveriesQuery,
  DeliveryDetail,
  DeliveryPrefillQuery,
  DeliveryPrefillResponse,
  DeliverySuppliersResponse,
  ListDeliveriesResponse,
  ReceiveDeliveryRequest,
  UpdateDeliveryRequest,
} from "@openbase/contracts";
import type { DbClient } from "@openbase/database";
import {
  createDeliveryOperation,
  receiveDeliveryOperation,
} from "./create-and-receive";
import { computeDeliveryPurchaseTotal } from "./helpers";
import {
  getDeliveryOperation,
  listDeliveriesOperation,
  listSuppliersOperation,
  prefillVariantsOperation,
} from "./queries";
import {
  deleteDeliveryOperation,
  updateDeliveryOperation,
} from "./update-and-delete";

export { computeDeliveryPurchaseTotal };

export interface DeliveriesService {
  listDeliveries(
    auth: AuthContext,
    query: DeliveriesQuery,
  ): Promise<ListDeliveriesResponse>;
  listSuppliers(auth: AuthContext): Promise<DeliverySuppliersResponse>;
  prefillVariants(
    auth: AuthContext,
    query: DeliveryPrefillQuery,
  ): Promise<DeliveryPrefillResponse>;
  getDelivery(auth: AuthContext, deliveryId: string): Promise<DeliveryDetail>;
  createDelivery(
    auth: AuthContext,
    input: CreateDeliveryRequest,
    idempotencyKey?: string,
  ): Promise<DeliveryDetail>;
  receiveDelivery(
    auth: AuthContext,
    deliveryId: string,
    input: ReceiveDeliveryRequest,
    idempotencyKey?: string,
  ): Promise<DeliveryDetail>;
  updateDelivery(
    auth: AuthContext,
    deliveryId: string,
    input: UpdateDeliveryRequest,
  ): Promise<DeliveryDetail>;
  deleteDelivery(auth: AuthContext, deliveryId: string): Promise<void>;
}

export function createDrizzleDeliveriesService(
  db: DbClient,
): DeliveriesService {
  return {
    listDeliveries: (auth, query) => listDeliveriesOperation(db, auth, query),
    listSuppliers: (auth) => listSuppliersOperation(db, auth),
    prefillVariants: (auth, query) => prefillVariantsOperation(db, auth, query),
    getDelivery: (auth, deliveryId) =>
      getDeliveryOperation(db, auth, deliveryId),
    createDelivery: (auth, input, idempotencyKey) =>
      createDeliveryOperation(db, auth, input, idempotencyKey),
    receiveDelivery: (auth, deliveryId, input, idempotencyKey) =>
      receiveDeliveryOperation(db, auth, deliveryId, input, idempotencyKey),
    updateDelivery: (auth, deliveryId, input) =>
      updateDeliveryOperation(db, auth, deliveryId, input),
    deleteDelivery: (auth, deliveryId) =>
      deleteDeliveryOperation(db, auth, deliveryId),
  };
}

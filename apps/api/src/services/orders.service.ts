import type { AuthContext } from "@openbase/authorization";
import {
  parseFeatureFlagsFromEnv,
  type BatchUpdateOrderStatus,
  type BatchUpdateOrderStatusResponse,
  type FeatureFlags,
  type ListOrdersResponse,
  type OrderDetailResponse,
  type OrderListQuery,
  type OrderSummary,
  type UpdateOrderStatusRequest,
} from "@openbase/contracts";
import type { DbClient } from "@openbase/database";
import {
  getOrderDetailOperation,
  listOrdersOperation,
} from "./orders/list-and-detail";
import {
  decodeOrdersCursor,
  encodeOrdersCursor,
  resolveOrderEffectiveCreatedAt,
} from "./orders/queries-and-mappers";
import {
  batchUpdateOrderStatusOperation,
  updateOrderStatusOperation,
} from "./orders/status-mutations";

export {
  decodeOrdersCursor,
  encodeOrdersCursor,
  resolveOrderEffectiveCreatedAt,
};

export interface OrdersService {
  listOrders(
    auth: AuthContext,
    query: OrderListQuery,
  ): Promise<ListOrdersResponse>;
  getOrderDetail(auth: AuthContext, id: string): Promise<OrderDetailResponse>;
  updateOrderStatus(
    auth: AuthContext,
    id: string,
    input: UpdateOrderStatusRequest,
    correlationId?: string,
  ): Promise<OrderSummary>;
  batchUpdateOrderStatus(
    auth: AuthContext,
    input: BatchUpdateOrderStatus,
    correlationId?: string,
  ): Promise<BatchUpdateOrderStatusResponse>;
}

export function createDrizzleOrdersService(
  db: DbClient,
  options?: {
    readonly getFeatureFlags?: () => FeatureFlags;
  },
): OrdersService {
  const getFeatureFlags =
    options?.getFeatureFlags ?? (() => parseFeatureFlagsFromEnv(process.env));

  return {
    listOrders: (auth, query) =>
      listOrdersOperation(db, getFeatureFlags, auth, query),
    getOrderDetail: (auth, id) =>
      getOrderDetailOperation(db, getFeatureFlags, auth, id),
    updateOrderStatus: (auth, id, input, correlationId) =>
      updateOrderStatusOperation(db, auth, id, input, correlationId),
    batchUpdateOrderStatus: (auth, input, correlationId) =>
      batchUpdateOrderStatusOperation(db, auth, input, correlationId),
  };
}

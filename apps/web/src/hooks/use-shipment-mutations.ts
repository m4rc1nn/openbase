"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { CancelShipmentResponse } from "@openbase/contracts";
import { cancelOrderShipment } from "@/lib/api";
import { queryKeys } from "@/lib/query-keys";

export function useCancelOrderShipmentMutation() {
  const queryClient = useQueryClient();

  return useMutation<CancelShipmentResponse, Error, string>({
    mutationFn: (orderId) => cancelOrderShipment(orderId),
    onSuccess: (_data, orderId) => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.orders.detail(orderId),
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.orders.all(),
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.shipments.all(),
      });
    },
  });
}

"use client";

import {
  InventoryMovementType,
  InventoryReferenceType,
  type InventoryMovement,
} from "@openbase/contracts";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatTimestamp } from "@/lib/formatters";
import { cn } from "@/lib/utils";
import { ExpiryBadge } from "./expiry-badge";

export interface ProductMovementsTableProps {
  readonly movements: readonly InventoryMovement[];
}

function getMovementTypeKey(type: InventoryMovementType) {
  switch (type) {
    case InventoryMovementType.RECEIPT:
      return "types.RECEIPT" as const;
    case InventoryMovementType.OPENING_BALANCE:
      return "types.OPENING_BALANCE" as const;
    case InventoryMovementType.RESERVATION:
      return "types.RESERVATION" as const;
    case InventoryMovementType.RELEASE:
      return "types.RELEASE" as const;
    case InventoryMovementType.DISPATCH:
      return "types.DISPATCH" as const;
    case InventoryMovementType.RETURN:
      return "types.RETURN" as const;
    default:
      return "types.ADJUSTMENT" as const;
  }
}

function getReferenceTypeKey(refType: InventoryReferenceType) {
  switch (refType) {
    case InventoryReferenceType.ORDER:
      return "references.ORDER" as const;
    case InventoryReferenceType.IMPORT:
      return "references.IMPORT" as const;
    case InventoryReferenceType.DELIVERY:
      return "references.DELIVERY" as const;
    default:
      return "references.MANUAL" as const;
  }
}

function formatSignedDelta(value: number): string {
  return value > 0 ? `+${value}` : String(value);
}

export function ProductMovementsTable({
  movements,
}: ProductMovementsTableProps) {
  const t = useTranslations("products.movementsTable");
  const locale = useLocale();

  return (
    <div className="overflow-hidden rounded-md border bg-card">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="h-8 text-xs">{t("columns.date")}</TableHead>
            <TableHead className="h-8 text-xs">{t("columns.type")}</TableHead>
            <TableHead className="h-8 text-right text-xs">
              {t("columns.change")}
            </TableHead>
            <TableHead className="h-8 text-right text-xs">
              {t("columns.resulting")}
            </TableHead>
            <TableHead className="h-8 text-xs">{t("columns.reason")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {movements.map((mov) => (
            <TableRow key={mov.id} className="text-xs">
              <TableCell className="py-2 whitespace-nowrap text-muted-foreground tabular-nums">
                {formatTimestamp(mov.createdAt, locale)}
              </TableCell>
              <TableCell className="py-2 whitespace-nowrap">
                <Badge variant="outline">
                  {t(getMovementTypeKey(mov.type))}
                </Badge>
              </TableCell>
              <TableCell className="py-2 text-right font-semibold whitespace-nowrap tabular-nums">
                <span
                  className={cn(
                    mov.deltaOnHand > 0
                      ? "text-emerald-600 dark:text-emerald-400"
                      : mov.deltaOnHand < 0
                        ? "text-destructive"
                        : "text-muted-foreground",
                  )}
                >
                  {formatSignedDelta(mov.deltaOnHand)}
                </span>
                {mov.deltaReserved !== 0 ? (
                  <span className="ml-1.5 text-[11px] font-normal text-muted-foreground">
                    (
                    {t("reservedChange", {
                      delta: formatSignedDelta(mov.deltaReserved),
                    })}
                    )
                  </span>
                ) : null}
              </TableCell>
              <TableCell className="py-2 text-right whitespace-nowrap tabular-nums">
                <span className="font-medium">
                  {t("resultingOnHand", { count: mov.resultingOnHand })}
                </span>
                {mov.resultingReserved > 0 ? (
                  <span className="ml-1.5 text-[11px] text-muted-foreground">
                    ({t("resultingReserved", { count: mov.resultingReserved })})
                  </span>
                ) : null}
              </TableCell>
              <TableCell className="max-w-[260px] py-2">
                <div className="truncate text-foreground">
                  {mov.referenceType === InventoryReferenceType.ORDER &&
                  mov.referenceId ? (
                    <Link
                      className="font-medium text-primary underline-offset-4 hover:underline"
                      href={`/orders/${encodeURIComponent(mov.referenceId)}`}
                    >
                      {mov.reason || t("references.ORDER")}
                    </Link>
                  ) : (
                    (mov.reason ?? "-")
                  )}
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                  <span>{t(getReferenceTypeKey(mov.referenceType))}</span>
                  {mov.expiresAt ? (
                    <ExpiryBadge expiresAt={mov.expiresAt} />
                  ) : null}
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

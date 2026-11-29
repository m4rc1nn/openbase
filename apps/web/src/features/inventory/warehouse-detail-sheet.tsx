"use client";

import { useState } from "react";
import type { Warehouse } from "@openbase/contracts";
import { Building2, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import { useToast } from "@/components/openbase/toast-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  useCreateWarehouseMutation,
  useUpdateWarehouseMutation,
  useWarehouses,
} from "./use-inventory-queries";

export interface WarehouseDetailSheetProps {
  readonly open: boolean;
  readonly focusedWarehouseId: string | null;
  readonly onClose: () => void;
}

export function WarehouseDetailSheet({
  open,
  focusedWarehouseId,
  onClose,
}: WarehouseDetailSheetProps) {
  const t = useTranslations("inventory.warehouses");
  const tCommon = useTranslations("common");
  const toast = useToast();

  const warehousesQuery = useWarehouses();
  const createMutation = useCreateWarehouseMutation();
  const updateMutation = useUpdateWarehouseMutation();

  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [editing, setEditing] = useState<Warehouse | null>(null);
  const [editName, setEditName] = useState("");

  const warehouses = warehousesQuery.data?.data ?? [];

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!code.trim() || !name.trim()) return;
    await createMutation.mutateAsync({
      code: code.trim().toUpperCase(),
      name: name.trim(),
    });
    setCode("");
    setName("");
    toast.success(t("createdToast"));
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing || !editName.trim()) return;
    await updateMutation.mutateAsync({
      warehouseId: editing.id,
      payload: { name: editName.trim() },
    });
    setEditing(null);
    toast.success(t("updatedToast"));
  };

  return (
    <Sheet open={open} onOpenChange={(nextOpen) => !nextOpen && onClose()}>
      <SheetContent
        side="right"
        className="w-full overflow-y-auto overscroll-contain p-0 sm:max-w-lg"
      >
        <SheetHeader className="border-b px-6 py-4">
          <SheetTitle className="flex items-center gap-2 text-base">
            <Building2 aria-hidden="true" className="size-4" />
            <span>{t("title")}</span>
          </SheetTitle>
          <SheetDescription>{t("description")}</SheetDescription>
        </SheetHeader>

        <div className="space-y-6 p-6">
          <div className="space-y-2.5">
            {warehouses.map((wh) => {
              const isFocused = focusedWarehouseId === wh.id;
              const isEditing = editing?.id === wh.id;

              if (isEditing) {
                return (
                  <form
                    key={wh.id}
                    onSubmit={handleSaveEdit}
                    className="space-y-2 rounded-lg border bg-muted/20 p-3"
                  >
                    {updateMutation.error ? (
                      <ProblemAlert
                        error={updateMutation.error}
                        title={t("title")}
                      />
                    ) : null}
                    <div className="text-xs font-mono text-muted-foreground">
                      {wh.code}
                    </div>
                    <Input
                      required
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                    />
                    <div className="flex justify-end gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setEditing(null)}
                      >
                        {tCommon("cancel")}
                      </Button>
                      <Button
                        type="submit"
                        size="sm"
                        disabled={updateMutation.isPending}
                      >
                        {t("save")}
                      </Button>
                    </div>
                  </form>
                );
              }

              return (
                <div
                  key={wh.id}
                  className={`flex items-center justify-between gap-3 rounded-lg border p-3 text-sm ${
                    isFocused ? "border-primary bg-primary/5" : ""
                  }`}
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-2">
                      <Badge variant="outline" translate="no">
                        {wh.code}
                      </Badge>
                      <span className="truncate font-medium">{wh.name}</span>
                      {wh.isDefault ? (
                        <Badge variant="secondary">{t("defaultBadge")}</Badge>
                      ) : null}
                    </div>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      updateMutation.reset();
                      setEditing(wh);
                      setEditName(wh.name);
                    }}
                  >
                    {t("rename")}
                  </Button>
                </div>
              );
            })}
          </div>

          <Separator />

          <form
            onSubmit={handleCreate}
            className="space-y-3 rounded-lg border bg-muted/20 p-4"
          >
            <div className="flex items-center gap-1.5 text-sm font-semibold">
              <Plus aria-hidden="true" className="size-4" />
              <span>{t("createHeading")}</span>
            </div>

            {createMutation.error ? (
              <ProblemAlert
                error={createMutation.error}
                title={t("createHeading")}
              />
            ) : null}

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label htmlFor="wh-code" className="text-xs font-medium">
                  {t("codeLabel")}
                </label>
                <Input
                  id="wh-code"
                  required
                  placeholder="WAW-2"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="wh-name" className="text-xs font-medium">
                  {t("nameLabel")}
                </label>
                <Input
                  id="wh-name"
                  required
                  placeholder="Warsaw Hub"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>
            </div>

            <Button type="submit" size="sm" disabled={createMutation.isPending}>
              {createMutation.isPending ? t("creating") : t("createSubmit")}
            </Button>
          </form>
        </div>
      </SheetContent>
    </Sheet>
  );
}

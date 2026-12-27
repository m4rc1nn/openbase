"use client";

import { useState } from "react";
import type { ProductSummary } from "@openbase/contracts";
import { Check, ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";
import { EntityThumbnail } from "@/components/openbase/entity-thumbnail";
import { ProblemAlert } from "@/components/openbase/problem-alert";
import { useToast } from "@/components/openbase/toast-provider";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { useUpdateProductMutation } from "./use-products-queries";

export interface ProductCoreCardProps {
  readonly product: ProductSummary;
}

export function ProductCoreCard({ product }: ProductCoreCardProps) {
  const t = useTranslations("products.detail");
  const tProducts = useTranslations("products");
  const toast = useToast();
  const updateProductMutation = useUpdateProductMutation(product.id);

  const [expanded, setExpanded] = useState(false);
  const [draft, setDraft] = useState<{
    readonly forKey: string;
    readonly name: string;
    readonly category: string;
    readonly description: string;
    readonly imageUrl: string;
  } | null>(null);

  const productVersionKey = `${product.id}:${product.updatedAt}`;
  const activeDraft =
    draft && draft.forKey === productVersionKey
      ? draft
      : {
          forKey: productVersionKey,
          name: product.name,
          category: product.category ?? "",
          description: product.description ?? "",
          imageUrl: product.imageUrl ?? "",
        };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeDraft.name.trim()) return;
    await updateProductMutation.mutateAsync({
      name: activeDraft.name.trim(),
      category: activeDraft.category.trim() || null,
      description: activeDraft.description.trim() || null,
      imageUrl: activeDraft.imageUrl.trim() || null,
    });
    toast.success(tProducts("toasts.updatedTitle"));
  };

  return (
    <Card>
      <CardHeader className="py-3">
        <div className="flex min-w-0 flex-col items-start justify-between gap-3 sm:flex-row sm:items-center">
          <div className="flex w-full min-w-0 flex-1 items-center gap-3 sm:w-auto">
            <EntityThumbnail
              src={activeDraft.imageUrl || product.variants[0]?.imageUrl}
              alt={activeDraft.name || product.name}
              size="md"
            />
            <div className="min-w-0 flex-1">
              <CardTitle className="break-words text-base">
                {t("productCoreSubtitle")}
              </CardTitle>
              {product.category ? (
                <div className="text-xs text-muted-foreground">
                  {product.category}
                </div>
              ) : null}
            </div>
          </div>

          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-expanded={expanded}
            onClick={() => setExpanded((prev) => !prev)}
          >
            <span>
              {expanded ? t("hideProductCore") : t("editProductHeading")}
            </span>
            <ChevronDown
              aria-hidden="true"
              className={cn(
                "size-3.5 transition-transform motion-reduce:transition-none",
                expanded && "rotate-180",
              )}
            />
          </Button>
        </div>
      </CardHeader>

      {expanded ? (
        <CardContent className="border-t pt-4">
          <form onSubmit={handleSave} className="space-y-4">
            {updateProductMutation.error ? (
              <ProblemAlert
                error={updateProductMutation.error}
                title={t("editProductHeading")}
              />
            ) : null}

            <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-4">
              <div className="space-y-1 lg:col-span-2">
                <label htmlFor="page-prod-name" className="text-xs font-medium">
                  {tProducts("form.name")}
                </label>
                <Input
                  id="page-prod-name"
                  required
                  autoComplete="off"
                  value={activeDraft.name}
                  onChange={(e) =>
                    setDraft({ ...activeDraft, name: e.target.value })
                  }
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="page-prod-cat" className="text-xs font-medium">
                  {tProducts("form.category")}
                </label>
                <Input
                  id="page-prod-cat"
                  autoComplete="off"
                  value={activeDraft.category}
                  onChange={(e) =>
                    setDraft({ ...activeDraft, category: e.target.value })
                  }
                />
              </div>

              <div className="space-y-1 md:col-span-2">
                <label
                  htmlFor="page-prod-image"
                  className="text-xs font-medium"
                >
                  {t("imageUrl")}
                </label>
                <Input
                  id="page-prod-image"
                  type="url"
                  autoComplete="off"
                  placeholder="https://…"
                  value={activeDraft.imageUrl}
                  onChange={(e) =>
                    setDraft({ ...activeDraft, imageUrl: e.target.value })
                  }
                />
              </div>

              <div className="space-y-1 md:col-span-2">
                <label htmlFor="page-prod-desc" className="text-xs font-medium">
                  {t("descriptionLabel")}
                </label>
                <Textarea
                  id="page-prod-desc"
                  rows={2}
                  value={activeDraft.description}
                  onChange={(e) =>
                    setDraft({ ...activeDraft, description: e.target.value })
                  }
                />
              </div>
            </div>

            <div className="flex justify-end">
              <Button
                type="submit"
                size="sm"
                disabled={updateProductMutation.isPending}
              >
                <Check aria-hidden="true" className="size-3.5" />
                <span>
                  {updateProductMutation.isPending ? t("saving") : t("save")}
                </span>
              </Button>
            </div>
          </form>
        </CardContent>
      ) : null}
    </Card>
  );
}

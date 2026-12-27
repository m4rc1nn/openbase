"use client";

import { useState } from "react";
import { Check, Copy, Link2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { formatTimestamp } from "@/lib/formatters";

export interface OneTimeLinkDialogProps {
  readonly open: boolean;
  readonly mode: "invite" | "reset";
  readonly email: string;
  readonly token: string | null;
  readonly expiresAt: string | null;
  readonly onOpenChange: (open: boolean) => void;
}

export function OneTimeLinkDialog({
  open,
  mode,
  email,
  token,
  expiresAt,
  onOpenChange,
}: OneTimeLinkDialogProps) {
  const t = useTranslations("users");
  const locale = useLocale();
  const [copied, setCopied] = useState(false);

  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const fullUrl = token
    ? `${origin}/reset-password?token=${encodeURIComponent(token)}`
    : "";

  const handleCopy = async () => {
    if (!fullUrl) return;
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopied(true);
      setTimeout(() => {
        setCopied(false);
      }, 2500);
    } catch {
      // Clipboard API unavailable; user can copy from read-only input
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Link2 aria-hidden="true" className="size-4 text-primary" />
            <span>
              {mode === "invite"
                ? t("linkDialog.inviteTitle")
                : t("linkDialog.resetTitle")}
            </span>
          </DialogTitle>
          <DialogDescription>
            {mode === "invite"
              ? t("linkDialog.inviteDescription", { email })
              : t("linkDialog.resetDescription", { email })}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <Input
              readOnly
              value={fullUrl}
              aria-label={t("linkDialog.urlLabel")}
              className="min-w-0 flex-1 font-mono text-xs"
              onFocus={(event) => {
                event.currentTarget.select();
              }}
            />
            <Button
              type="button"
              variant="outline"
              className="shrink-0"
              onClick={() => {
                void handleCopy();
              }}
            >
              {copied ? (
                <Check aria-hidden="true" className="size-4" />
              ) : (
                <Copy aria-hidden="true" className="size-4" />
              )}
              <span>
                {copied ? t("linkDialog.copied") : t("linkDialog.copy")}
              </span>
            </Button>
          </div>

          {expiresAt ? (
            <p className="text-xs text-muted-foreground">
              {t("linkDialog.expiresAt", {
                date: formatTimestamp(expiresAt, locale),
              })}
            </p>
          ) : null}

          <p className="rounded-md border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs text-foreground">
            {t("linkDialog.shownOnceWarning")}
          </p>
        </div>

        <DialogFooter>
          <Button
            type="button"
            onClick={() => {
              onOpenChange(false);
            }}
          >
            {t("linkDialog.done")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

"use client";

import { useEffect, useState } from "react";
import { Check, Copy } from "lucide-react";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

export interface CopyableIdProps {
  readonly value: string;
  readonly prefix?: string;
  readonly className?: string;
}

function formatShortId(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length <= 12) {
    return trimmed;
  }
  return `${trimmed.slice(0, 8)}…`;
}

export function CopyableId({
  value,
  prefix = "ID:",
  className,
}: CopyableIdProps) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);

  const handleCopy = async () => {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      try {
        await navigator.clipboard.writeText(value);
        setCopied(true);
      } catch {
        // Clipboard API may reject on insecure HTTP LAN origins.
      }
    }
  };

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            translate="no"
            onClick={handleCopy}
            aria-label={`${prefix} ${value}`}
            className={cn(
              "inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              className,
            )}
          />
        }
      >
        <span>
          {prefix} {formatShortId(value)}
        </span>
        {copied ? (
          <Check aria-hidden="true" className="size-3 text-emerald-500" />
        ) : (
          <Copy aria-hidden="true" className="size-3 opacity-70" />
        )}
      </TooltipTrigger>
      <TooltipContent side="bottom" className="font-mono text-xs">
        {value}
      </TooltipContent>
    </Tooltip>
  );
}

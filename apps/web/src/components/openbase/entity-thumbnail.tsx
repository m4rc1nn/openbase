"use client";

import { useState } from "react";
import { Package } from "lucide-react";
import { cn } from "@/lib/utils";

export type EntityThumbnailSize = "sm" | "md" | "lg";

const SIZE_CLASSES: Readonly<Record<EntityThumbnailSize, string>> = {
  sm: "size-9 rounded-md",
  md: "size-11 rounded-lg",
  lg: "size-16 rounded-lg",
};

const SIZE_PIXELS: Readonly<Record<EntityThumbnailSize, number>> = {
  sm: 36,
  md: 44,
  lg: 64,
};

const ICON_CLASSES: Readonly<Record<EntityThumbnailSize, string>> = {
  sm: "size-4",
  md: "size-5",
  lg: "size-7",
};

export function sanitizeImageUrl(
  raw: string | null | undefined,
): string | null {
  if (!raw) {
    return null;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export interface EntityThumbnailProps {
  readonly src?: string | null;
  readonly alt: string;
  readonly size?: EntityThumbnailSize;
  readonly className?: string;
}

export function EntityThumbnail({
  src,
  alt,
  size = "sm",
  className,
}: EntityThumbnailProps) {
  const safeSrc = sanitizeImageUrl(src);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const showImage = safeSrc !== null && failedSrc !== safeSrc;

  return (
    <div
      className={cn(
        "relative flex shrink-0 items-center justify-center overflow-hidden border bg-muted/40 text-muted-foreground",
        SIZE_CLASSES[size],
        className,
      )}
    >
      {showImage ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={safeSrc}
          alt={alt}
          width={SIZE_PIXELS[size]}
          height={SIZE_PIXELS[size]}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailedSrc(safeSrc)}
          className="size-full object-cover"
        />
      ) : (
        <Package aria-hidden="true" className={ICON_CLASSES[size]} />
      )}
    </div>
  );
}

"use client";

import { useState } from "react";
import { Layers } from "lucide-react";
import { cn } from "@/lib/utils";
import { sanitizeImageUrl, type EntityThumbnailSize } from "./entity-thumbnail";

const SIZE_CLASSES: Readonly<Record<EntityThumbnailSize, string>> = {
  sm: "size-9 rounded-md",
  md: "size-11 rounded-lg",
  lg: "size-16 rounded-lg",
};

const ICON_CLASSES: Readonly<Record<EntityThumbnailSize, string>> = {
  sm: "size-4",
  md: "size-5",
  lg: "size-7",
};

export interface SetThumbnailProps {
  readonly images: readonly (string | null | undefined)[];
  readonly fallbackSrc?: string | null;
  readonly alt: string;
  readonly size?: EntityThumbnailSize;
  readonly className?: string;
}

export function SetThumbnail({
  images,
  fallbackSrc,
  alt,
  size = "sm",
  className,
}: SetThumbnailProps) {
  const [failedUrls, setFailedUrls] = useState<ReadonlySet<string>>(
    () => new Set(),
  );

  const markFailed = (url: string) => {
    setFailedUrls((prev) => {
      if (prev.has(url)) {
        return prev;
      }
      const next = new Set(prev);
      next.add(url);
      return next;
    });
  };

  const validImages: string[] = [];
  for (const raw of images) {
    const safe = sanitizeImageUrl(raw);
    if (safe && !failedUrls.has(safe)) {
      validImages.push(safe);
    }
  }

  const safeFallback = sanitizeImageUrl(fallbackSrc);
  const showFallback =
    validImages.length === 0 &&
    safeFallback !== null &&
    !failedUrls.has(safeFallback);

  const overflowCount = validImages.length > 4 ? validImages.length - 3 : 0;
  const visibleImages =
    overflowCount > 0 ? validImages.slice(0, 3) : validImages.slice(0, 4);

  return (
    <div
      className={cn(
        "relative flex shrink-0 items-center justify-center overflow-hidden border bg-muted/40 text-muted-foreground",
        SIZE_CLASSES[size],
        className,
      )}
    >
      {visibleImages.length === 0 ? (
        showFallback && safeFallback ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={safeFallback}
            alt={alt}
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => markFailed(safeFallback)}
            className="size-full object-cover"
          />
        ) : (
          <Layers aria-hidden="true" className={ICON_CLASSES[size]} />
        )
      ) : visibleImages.length === 1 && visibleImages[0] ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={visibleImages[0]}
          alt={alt}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => {
            if (visibleImages[0]) markFailed(visibleImages[0]);
          }}
          className="size-full object-cover"
        />
      ) : visibleImages.length === 2 ? (
        <div className="grid size-full grid-cols-2 gap-px bg-border">
          {visibleImages.map((src, index) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              key={`${src}-${index}`}
              src={src}
              alt=""
              aria-hidden="true"
              loading="lazy"
              referrerPolicy="no-referrer"
              onError={() => markFailed(src)}
              className="size-full object-cover"
            />
          ))}
        </div>
      ) : (
        <div className="grid size-full grid-cols-2 grid-rows-2 gap-px bg-border">
          {visibleImages.map((src, index) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              key={`${src}-${index}`}
              src={src}
              alt=""
              aria-hidden="true"
              loading="lazy"
              referrerPolicy="no-referrer"
              onError={() => markFailed(src)}
              className={cn(
                "size-full object-cover",
                visibleImages.length === 3 && overflowCount === 0 && index === 0
                  ? "row-span-2"
                  : "",
              )}
            />
          ))}
          {overflowCount > 0 ? (
            <span className="flex size-full items-center justify-center bg-muted text-[10px] font-semibold text-foreground tabular-nums">
              +{overflowCount}
            </span>
          ) : null}
        </div>
      )}
    </div>
  );
}

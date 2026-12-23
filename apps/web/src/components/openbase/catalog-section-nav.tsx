"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

interface CatalogSectionNavProps {
  readonly active: "products" | "sets";
  readonly productsLabel: string;
  readonly setsLabel: string;
}

export function CatalogSectionNav({
  active,
  productsLabel,
  setsLabel,
}: CatalogSectionNavProps) {
  const pathname = usePathname();
  const items = [
    { id: "products", href: "/products", label: productsLabel },
    { id: "sets", href: "/sets", label: setsLabel },
  ] as const;

  return (
    <nav
      aria-label={productsLabel}
      className="flex gap-1 border-b border-border"
    >
      {items.map((item) => {
        const selected = active === item.id;
        const current =
          selected &&
          (pathname === item.href || pathname?.startsWith(`${item.href}/`));
        return (
          <Link
            key={item.id}
            href={item.href}
            aria-current={current ? "page" : undefined}
            className={cn(
              "rounded-t-md border-b-2 px-4 py-3 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              selected
                ? "border-primary font-medium text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}

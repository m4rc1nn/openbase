export type NavIconName =
  "overview" | "orders" | "packing" | "integrations" | "api-keys";

export type NavTranslationKey =
  "overview" | "orders" | "packing" | "integrations" | "apiKeys";

export interface NavItem {
  readonly key: NavTranslationKey;
  readonly href: string;
  readonly icon: NavIconName;
}

export const PRIMARY_NAV_ITEMS: readonly NavItem[] = [
  {
    key: "overview",
    href: "/",
    icon: "overview",
  },
  {
    key: "orders",
    href: "/orders",
    icon: "orders",
  },
  {
    key: "packing",
    href: "/packing",
    icon: "packing",
  },
  {
    key: "integrations",
    href: "/integrations",
    icon: "integrations",
  },
  {
    key: "apiKeys",
    href: "/api-keys",
    icon: "api-keys",
  },
];

export function resolveActiveNavItem(pathname: string): NavItem {
  const exact = PRIMARY_NAV_ITEMS.find((item) => item.href === pathname);
  if (exact) {
    return exact;
  }

  const prefix = PRIMARY_NAV_ITEMS.find(
    (item) => item.href !== "/" && pathname.startsWith(`${item.href}/`),
  );
  return (
    prefix ??
    PRIMARY_NAV_ITEMS[0] ?? {
      key: "overview",
      href: "/",
      icon: "overview",
    }
  );
}

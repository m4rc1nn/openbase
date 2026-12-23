import type { Permission } from "@openbase/authorization";

export type NavIconName =
  | "overview"
  | "orders"
  | "packing"
  | "products"
  | "inventory"
  | "marketplace-offers"
  | "integrations"
  | "deliveryOrders"
  | "users";

export type NavTranslationKey =
  | "overview"
  | "orders"
  | "packing"
  | "products"
  | "inventory"
  | "marketplaceOffers"
  | "integrations"
  | "deliveryOrders"
  | "users";

export type NavGroupKey =
  "overview" | "fulfillment" | "catalog" | "warehouse" | "settings";

export interface NavItem {
  readonly key: NavTranslationKey;
  readonly href: string;
  readonly icon: NavIconName;
  readonly requiredScope?: Permission;
}

export interface NavGroup {
  readonly key: NavGroupKey;
  readonly items: readonly NavItem[];
}

export const NAV_GROUPS: readonly NavGroup[] = [
  {
    key: "overview",
    items: [
      {
        key: "overview",
        href: "/",
        icon: "overview",
      },
    ],
  },
  {
    key: "fulfillment",
    items: [
      {
        key: "orders",
        href: "/orders",
        icon: "orders",
        requiredScope: "orders:read",
      },
      {
        key: "packing",
        href: "/packing",
        icon: "packing",
        requiredScope: "orders:read",
      },
    ],
  },
  {
    key: "catalog",
    items: [
      {
        key: "products",
        href: "/products",
        icon: "products",
        requiredScope: "products:read",
      },
      {
        key: "marketplaceOffers",
        href: "/marketplace-offers",
        icon: "marketplace-offers",
        requiredScope: "products:read",
      },
    ],
  },
  {
    key: "warehouse",
    items: [
      {
        key: "inventory",
        href: "/inventory",
        icon: "inventory",
        requiredScope: "inventory:read",
      },
      {
        key: "deliveryOrders",
        href: "/delivery-orders",
        icon: "deliveryOrders",
        requiredScope: "inventory:read",
      },
    ],
  },
  {
    key: "settings",
    items: [
      {
        key: "integrations",
        href: "/integrations",
        icon: "integrations",
        requiredScope: "integrations:read",
      },
      {
        key: "users",
        href: "/settings/users",
        icon: "users",
        requiredScope: "users:read",
      },
    ],
  },
];

export const PRIMARY_NAV_ITEMS: readonly NavItem[] = NAV_GROUPS.flatMap(
  (group) => group.items,
);

export function filterNavGroupsByScopes(
  scopes: readonly string[] | undefined,
): readonly NavGroup[] {
  if (!scopes) {
    return NAV_GROUPS;
  }
  const scopeSet = new Set(scopes);
  return NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter(
      (item) => !item.requiredScope || scopeSet.has(item.requiredScope),
    ),
  })).filter((group) => group.items.length > 0);
}

export interface ActiveNavContext {
  readonly groupKey: NavGroupKey;
  readonly item: NavItem;
}

export function resolveActiveNavContext(pathname: string): ActiveNavContext {
  if (pathname === "/sets" || pathname.startsWith("/sets/")) {
    const products = NAV_GROUPS.flatMap((group) => group.items).find(
      (item) => item.key === "products",
    );
    if (products) return { groupKey: "catalog", item: products };
  }
  if (pathname === "/deliveries" || pathname.startsWith("/deliveries/")) {
    const inventory = NAV_GROUPS.flatMap((group) => group.items).find(
      (item) => item.key === "inventory",
    );
    if (inventory) return { groupKey: "warehouse", item: inventory };
  }

  for (const group of NAV_GROUPS) {
    const exact = group.items.find((item) => item.href === pathname);
    if (exact) {
      return { groupKey: group.key, item: exact };
    }
  }

  for (const group of NAV_GROUPS) {
    const prefix = group.items.find(
      (item) => item.href !== "/" && pathname.startsWith(`${item.href}/`),
    );
    if (prefix) {
      return { groupKey: group.key, item: prefix };
    }
  }

  return {
    groupKey: "overview",
    item: PRIMARY_NAV_ITEMS[0] ?? {
      key: "overview",
      href: "/",
      icon: "overview",
    },
  };
}

export function resolveActiveNavItem(pathname: string): NavItem {
  return resolveActiveNavContext(pathname).item;
}

export type NavIconName =
  "overview" | "orders" | "packing" | "integrations" | "api-keys";

export interface NavItem {
  readonly label: string;
  readonly href: string;
  readonly description: string;
  readonly icon: NavIconName;
}

export const PRIMARY_NAV_ITEMS: readonly NavItem[] = [
  {
    label: "Overview",
    href: "/",
    description: "Live API, PostgreSQL, and Temporal readiness.",
    icon: "overview",
  },
  {
    label: "Orders",
    href: "/orders",
    description: "Unified multi-channel order inbox and status transitions.",
    icon: "orders",
  },
  {
    label: "Packing",
    href: "/packing",
    description: "Warehouse packing station, courier dispatch, and labels.",
    icon: "packing",
  },
  {
    label: "Integrations",
    href: "/integrations",
    description: "Marketplace, courier, and invoicing connector settings.",
    icon: "integrations",
  },
  {
    label: "API Keys",
    href: "/api-keys",
    description: "Scoped programmatic access keys and RBAC credentials.",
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
      label: "Overview",
      href: "/",
      description: "Live API, PostgreSQL, and Temporal readiness.",
      icon: "overview",
    }
  );
}

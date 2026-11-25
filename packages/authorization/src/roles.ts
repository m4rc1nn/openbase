export const ROLES = ["admin", "manager", "warehouse_picker"] as const;

export type Role = (typeof ROLES)[number];

const ROLE_SET: ReadonlySet<unknown> = new Set(ROLES);

export function isRole(value: unknown): value is Role {
  return ROLE_SET.has(value);
}

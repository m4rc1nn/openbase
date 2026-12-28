import { ROLES, type Role } from "@openbase/authorization";
import { Type, type Static } from "@sinclair/typebox";
import { FeatureFlagsSchema } from "./features";

export const UserRoleSchema = Type.Union(
  ROLES.map((role) => Type.Literal(role)),
);
export type UserRole = Role;

export const USER_STATUSES = ["ACTIVE", "DISABLED"] as const;
export const UserStatusSchema = Type.Union([
  Type.Literal("ACTIVE"),
  Type.Literal("DISABLED"),
]);
export type UserStatus = Static<typeof UserStatusSchema>;

export const PASSWORD_RESET_PURPOSES = ["INVITE", "RESET"] as const;
export const PasswordResetPurposeSchema = Type.Union([
  Type.Literal("INVITE"),
  Type.Literal("RESET"),
]);
export type PasswordResetPurpose = Static<typeof PasswordResetPurposeSchema>;

export const AuthenticatedUserSchema = Type.Object(
  {
    id: Type.String({ format: "uuid" }),
    accountId: Type.String({ format: "uuid" }),
    email: Type.String({ format: "email" }),
    name: Type.Union([Type.String(), Type.Null()]),
    role: UserRoleSchema,
    status: UserStatusSchema,
    scopes: Type.Array(Type.String({ minLength: 1 })),
    mustChangePassword: Type.Boolean(),
    lastLoginAt: Type.Union([
      Type.String({ format: "date-time" }),
      Type.Null(),
    ]),
    createdAt: Type.String({ format: "date-time" }),
  },
  { additionalProperties: false },
);
export type AuthenticatedUser = Static<typeof AuthenticatedUserSchema>;

export const SetupStatusResponseSchema = Type.Object(
  {
    initialized: Type.Boolean(),
  },
  { additionalProperties: false },
);
export type SetupStatusResponse = Static<typeof SetupStatusResponseSchema>;

export const CompleteSetupRequestSchema = Type.Object(
  {
    email: Type.String({ format: "email", maxLength: 320 }),
    password: Type.String({ minLength: 12, maxLength: 128 }),
  },
  { additionalProperties: false },
);
export type CompleteSetupRequest = Static<typeof CompleteSetupRequestSchema>;

export const LoginRequestSchema = Type.Object(
  {
    email: Type.String({ format: "email", maxLength: 320 }),
    password: Type.String({ minLength: 1, maxLength: 128 }),
  },
  { additionalProperties: false },
);
export type LoginRequest = Static<typeof LoginRequestSchema>;

export const AuthSessionApiResponseSchema = Type.Object(
  {
    user: AuthenticatedUserSchema,
    sessionToken: Type.String({ minLength: 1 }),
    expiresAt: Type.String({ format: "date-time" }),
  },
  { additionalProperties: false },
);
export type AuthSessionApiResponse = Static<
  typeof AuthSessionApiResponseSchema
>;

export const AuthUserResponseSchema = Type.Object(
  {
    user: AuthenticatedUserSchema,
    features: Type.Optional(FeatureFlagsSchema),
  },
  { additionalProperties: false },
);
export type AuthUserResponse = Static<typeof AuthUserResponseSchema>;

export const AuthStatusResponseSchema = Type.Object(
  {
    initialized: Type.Boolean(),
    authenticated: Type.Boolean(),
    user: Type.Union([AuthenticatedUserSchema, Type.Null()]),
  },
  { additionalProperties: false },
);
export type AuthStatusResponse = Static<typeof AuthStatusResponseSchema>;

export const ChangePasswordRequestSchema = Type.Object(
  {
    currentPassword: Type.String({ minLength: 1, maxLength: 128 }),
    newPassword: Type.String({ minLength: 12, maxLength: 128 }),
  },
  { additionalProperties: false },
);
export type ChangePasswordRequest = Static<typeof ChangePasswordRequestSchema>;

export const ResetPasswordRequestSchema = Type.Object(
  {
    token: Type.String({ minLength: 16, maxLength: 256 }),
    newPassword: Type.String({ minLength: 12, maxLength: 128 }),
  },
  { additionalProperties: false },
);
export type ResetPasswordRequest = Static<typeof ResetPasswordRequestSchema>;

export const AuthMessageResponseSchema = Type.Object(
  {
    ok: Type.Boolean(),
  },
  { additionalProperties: false },
);
export type AuthMessageResponse = Static<typeof AuthMessageResponseSchema>;

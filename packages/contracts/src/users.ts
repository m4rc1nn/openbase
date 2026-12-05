import { Type, type Static } from "@sinclair/typebox";
import { UserRoleSchema, UserStatusSchema } from "./auth";

export const UserSummarySchema = Type.Object(
  {
    id: Type.String({ format: "uuid" }),
    accountId: Type.String({ format: "uuid" }),
    email: Type.String({ format: "email" }),
    name: Type.Union([Type.String(), Type.Null()]),
    role: UserRoleSchema,
    status: UserStatusSchema,
    mustChangePassword: Type.Boolean(),
    hasPassword: Type.Boolean(),
    lastLoginAt: Type.Union([
      Type.String({ format: "date-time" }),
      Type.Null(),
    ]),
    createdAt: Type.String({ format: "date-time" }),
    updatedAt: Type.String({ format: "date-time" }),
  },
  { additionalProperties: false },
);
export type UserSummary = Static<typeof UserSummarySchema>;

export const ListUsersResponseSchema = Type.Object(
  {
    data: Type.Array(UserSummarySchema),
  },
  { additionalProperties: false },
);
export type ListUsersResponse = Static<typeof ListUsersResponseSchema>;

export const CreateUserRequestSchema = Type.Object(
  {
    email: Type.String({ format: "email", maxLength: 320 }),
    name: Type.Optional(
      Type.Union([Type.String({ minLength: 1, maxLength: 120 }), Type.Null()]),
    ),
    role: UserRoleSchema,
    temporaryPassword: Type.Optional(
      Type.String({ minLength: 12, maxLength: 128 }),
    ),
  },
  { additionalProperties: false },
);
export type CreateUserRequest = Static<typeof CreateUserRequestSchema>;

export const CreateUserResponseSchema = Type.Object(
  {
    user: UserSummarySchema,
    inviteToken: Type.Union([Type.String({ minLength: 1 }), Type.Null()]),
    inviteExpiresAt: Type.Union([
      Type.String({ format: "date-time" }),
      Type.Null(),
    ]),
  },
  { additionalProperties: false },
);
export type CreateUserResponse = Static<typeof CreateUserResponseSchema>;

export const UpdateUserRequestSchema = Type.Object(
  {
    name: Type.Optional(
      Type.Union([Type.String({ minLength: 1, maxLength: 120 }), Type.Null()]),
    ),
    role: Type.Optional(UserRoleSchema),
    status: Type.Optional(UserStatusSchema),
  },
  { additionalProperties: false, minProperties: 1 },
);
export type UpdateUserRequest = Static<typeof UpdateUserRequestSchema>;

export const IssuePasswordResetResponseSchema = Type.Object(
  {
    resetToken: Type.String({ minLength: 1 }),
    expiresAt: Type.String({ format: "date-time" }),
  },
  { additionalProperties: false },
);
export type IssuePasswordResetResponse = Static<
  typeof IssuePasswordResetResponseSchema
>;

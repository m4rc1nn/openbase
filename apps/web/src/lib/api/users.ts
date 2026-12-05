import type {
  CreateUserRequest,
  CreateUserResponse,
  IssuePasswordResetResponse,
  ListUsersResponse,
  UpdateUserRequest,
  UserSummary,
} from "@openbase/contracts";
import { apiRequest } from "./client";

export function listUsers(): Promise<ListUsersResponse> {
  return apiRequest<ListUsersResponse>("/v1/users");
}

export function createUser(
  input: CreateUserRequest,
): Promise<CreateUserResponse> {
  return apiRequest<CreateUserResponse>("/v1/users", {
    method: "POST",
    body: input,
  });
}

export function updateUser(
  userId: string,
  input: UpdateUserRequest,
): Promise<UserSummary> {
  return apiRequest<UserSummary>(`/v1/users/${encodeURIComponent(userId)}`, {
    method: "PATCH",
    body: input,
  });
}

export function issueUserPasswordReset(
  userId: string,
): Promise<IssuePasswordResetResponse> {
  return apiRequest<IssuePasswordResetResponse>(
    `/v1/users/${encodeURIComponent(userId)}/reset-password`,
    {
      method: "POST",
    },
  );
}

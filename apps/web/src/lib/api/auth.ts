import type {
  AuthMessageResponse,
  AuthStatusResponse,
  AuthUserResponse,
  ChangePasswordRequest,
  CompleteSetupRequest,
  LoginRequest,
  ResetPasswordRequest,
} from "@openbase/contracts";
import { parseApiErrorResponse } from "./errors";

async function authFetch<T>(
  url: string,
  options: { method: "GET" | "POST"; body?: unknown },
): Promise<T> {
  const headers = new Headers({
    accept: "application/json",
  });
  let serializedBody: string | undefined;
  if (options.body !== undefined) {
    headers.set("content-type", "application/json");
    serializedBody = JSON.stringify(options.body);
  }

  const response = await fetch(url, {
    method: options.method,
    headers,
    body: serializedBody,
    cache: "no-store",
  });

  if (!response.ok) {
    throw await parseApiErrorResponse(response);
  }

  const parsed: T = await response.json();
  return parsed;
}

export function getAuthStatus(): Promise<AuthStatusResponse> {
  return authFetch<AuthStatusResponse>("/api/auth/status", { method: "GET" });
}

export function completeSetup(
  input: CompleteSetupRequest,
): Promise<AuthUserResponse> {
  return authFetch<AuthUserResponse>("/api/auth/setup", {
    method: "POST",
    body: input,
  });
}

export function loginWithPassword(
  input: LoginRequest,
): Promise<AuthUserResponse> {
  return authFetch<AuthUserResponse>("/api/auth/login", {
    method: "POST",
    body: input,
  });
}

export function logoutSession(): Promise<AuthMessageResponse> {
  return authFetch<AuthMessageResponse>("/api/auth/logout", {
    method: "POST",
  });
}

export function logoutAllSessions(): Promise<AuthMessageResponse> {
  return authFetch<AuthMessageResponse>("/api/auth/logout-all", {
    method: "POST",
  });
}

export function changeOwnPassword(
  input: ChangePasswordRequest,
): Promise<AuthUserResponse> {
  return authFetch<AuthUserResponse>("/api/auth/password", {
    method: "POST",
    body: input,
  });
}

export function resetPasswordWithToken(
  input: ResetPasswordRequest,
): Promise<AuthMessageResponse> {
  return authFetch<AuthMessageResponse>("/api/auth/reset-password", {
    method: "POST",
    body: input,
  });
}

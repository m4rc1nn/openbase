import { cache } from "react";
import { cookies } from "next/headers";
import {
  AuthUserResponseSchema,
  DEFAULT_FEATURE_FLAGS,
  isContractValue,
  SetupStatusResponseSchema,
  type AuthenticatedUser,
  type AuthUserResponse,
  type FeatureFlags,
  type SetupStatusResponse,
} from "@openbase/contracts";
import { getBffConfig } from "@/lib/bff/config";

export interface ServerAuthState {
  readonly initialized: boolean;
  readonly user: AuthenticatedUser | null;
  readonly features: FeatureFlags;
  readonly apiReachable: boolean;
}

function isSetupStatus(value: unknown): value is SetupStatusResponse {
  return isContractValue(SetupStatusResponseSchema, value);
}

function isAuthUserResponse(value: unknown): value is AuthUserResponse {
  return isContractValue(AuthUserResponseSchema, value);
}

async function loadServerAuthState(): Promise<ServerAuthState> {
  const config = getBffConfig();

  let initialized: boolean;
  try {
    const setupRes = await fetch(`${config.apiBaseUrl}/api/v1/setup/status`, {
      method: "GET",
      headers: { accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(5_000),
    });

    if (!setupRes.ok) {
      return {
        initialized: false,
        user: null,
        features: DEFAULT_FEATURE_FLAGS,
        apiReachable: false,
      };
    }

    const setupJson: unknown = await setupRes.json();
    if (!isSetupStatus(setupJson)) {
      return {
        initialized: false,
        user: null,
        features: DEFAULT_FEATURE_FLAGS,
        apiReachable: false,
      };
    }
    initialized = setupJson.initialized;
  } catch {
    return {
      initialized: false,
      user: null,
      features: DEFAULT_FEATURE_FLAGS,
      apiReachable: false,
    };
  }

  if (!initialized) {
    return {
      initialized: false,
      user: null,
      features: DEFAULT_FEATURE_FLAGS,
      apiReachable: true,
    };
  }

  const cookieStore = await cookies();
  const sessionToken = cookieStore.get(config.sessionCookieName)?.value;
  if (!sessionToken) {
    return {
      initialized: true,
      user: null,
      features: DEFAULT_FEATURE_FLAGS,
      apiReachable: true,
    };
  }

  try {
    const meRes = await fetch(`${config.apiBaseUrl}/api/v1/auth/me`, {
      method: "GET",
      headers: {
        accept: "application/json",
        "x-openbase-session": sessionToken,
      },
      cache: "no-store",
      signal: AbortSignal.timeout(5_000),
    });

    if (!meRes.ok) {
      return {
        initialized: true,
        user: null,
        features: DEFAULT_FEATURE_FLAGS,
        apiReachable: true,
      };
    }

    const meJson: unknown = await meRes.json();
    if (!isAuthUserResponse(meJson)) {
      return {
        initialized: true,
        user: null,
        features: DEFAULT_FEATURE_FLAGS,
        apiReachable: true,
      };
    }

    return {
      initialized: true,
      user: meJson.user,
      features: meJson.features ?? DEFAULT_FEATURE_FLAGS,
      apiReachable: true,
    };
  } catch {
    return {
      initialized: true,
      user: null,
      features: DEFAULT_FEATURE_FLAGS,
      apiReachable: false,
    };
  }
}

export const getServerAuthState = cache(loadServerAuthState);

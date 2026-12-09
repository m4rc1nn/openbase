"use client";

import { createContext, useContext, type ReactNode } from "react";
import {
  DEFAULT_FEATURE_FLAGS,
  type AuthenticatedUser,
  type FeatureFlags,
} from "@openbase/contracts";

interface AuthContextValue {
  readonly user: AuthenticatedUser | null;
  readonly features: FeatureFlags;
}

const AuthContext = createContext<AuthContextValue>({
  user: null,
  features: DEFAULT_FEATURE_FLAGS,
});

export interface AuthProviderProps {
  readonly user: AuthenticatedUser | null;
  readonly features?: FeatureFlags;
  readonly children: ReactNode;
}

export function AuthProvider({
  user,
  features = DEFAULT_FEATURE_FLAGS,
  children,
}: AuthProviderProps) {
  return (
    <AuthContext.Provider value={{ user, features }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  return useContext(AuthContext);
}

export function useFeatureFlags(): FeatureFlags {
  return useContext(AuthContext).features;
}

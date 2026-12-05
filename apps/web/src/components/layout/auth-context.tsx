"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { AuthenticatedUser } from "@openbase/contracts";

interface AuthContextValue {
  readonly user: AuthenticatedUser | null;
}

const AuthContext = createContext<AuthContextValue>({ user: null });

export interface AuthProviderProps {
  readonly user: AuthenticatedUser | null;
  readonly children: ReactNode;
}

export function AuthProvider({ user, children }: AuthProviderProps) {
  return (
    <AuthContext.Provider value={{ user }}>{children}</AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  return useContext(AuthContext);
}

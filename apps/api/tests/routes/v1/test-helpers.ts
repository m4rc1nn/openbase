import { exportSPKI, generateKeyPair, SignJWT } from "jose";
import type { Permission, Role } from "@openbase/authorization";
import { buildApp, type BuildAppOptions } from "../../../src/app";
import { loadEnv } from "../../../src/config/env";
import type { AppServices } from "../../../src/services/index";

export interface JwtTestContext {
  issuer: string;
  audience: string;
  signUserToken: (options: {
    sub?: string;
    accountId?: string;
    role?: Role;
    scopes: readonly Permission[];
  }) => Promise<string>;
  createApp: (
    services?: AppServices,
    extra?: Partial<BuildAppOptions>,
  ) => ReturnType<typeof buildApp>;
}

export async function createJwtTestContext(): Promise<JwtTestContext> {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const spki = await exportSPKI(publicKey);
  const issuer = "https://auth.openbase.test";
  const audience = "openbase-api";

  const env = loadEnv({
    NODE_ENV: "test",
    JWT_ISSUER: issuer,
    JWT_AUDIENCE: audience,
    JWT_PUBLIC_KEY: spki,
    JWT_ALGORITHMS: "RS256",
  });

  return {
    issuer,
    audience,
    async signUserToken({
      sub = "user-1",
      accountId = "550e8400-e29b-41d4-a716-446655440000",
      role = "admin",
      scopes,
    }) {
      return new SignJWT({
        accountId,
        role,
        scopes: [...scopes],
      })
        .setProtectedHeader({ alg: "RS256" })
        .setSubject(sub)
        .setIssuer(issuer)
        .setAudience(audience)
        .setIssuedAt()
        .setExpirationTime("10m")
        .sign(privateKey);
    },
    async createApp(services = {}, extra = {}) {
      return buildApp({
        env,
        services,
        ...extra,
      });
    },
  };
}

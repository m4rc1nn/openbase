import {
  resolveIntegrationBaseUrl,
  type EncryptedCredentialsDto,
} from "@openbase/contracts";
import { isRecord } from "@openbase/integrations-core";
import type { CredentialVault } from "@openbase/security";

export interface IntegrationCredentialSource {
  readonly id: string;
  readonly accountId: string;
  readonly provider: string;
  readonly encryptedCredentials: EncryptedCredentialsDto;
  readonly config?: unknown;
}

export function resolveIntegrationRuntimeCredentials(
  vault: CredentialVault,
  integration: IntegrationCredentialSource,
): Record<string, unknown> {
  const decrypted = vault.decrypt(integration.encryptedCredentials);
  decrypted.accountId = integration.accountId;
  decrypted.integrationId = integration.id;

  const config = isRecord(integration.config) ? integration.config : undefined;
  const resolvedBaseUrl = resolveIntegrationBaseUrl(
    integration.provider,
    decrypted,
    config,
  );
  if (resolvedBaseUrl) {
    decrypted.baseUrl = resolvedBaseUrl;
  }

  return decrypted;
}

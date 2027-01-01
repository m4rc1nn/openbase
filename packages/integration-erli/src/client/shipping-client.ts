import { isIP } from "node:net";
import {
  erliParcelArrayValidator,
  erliParcelValidator,
  erliPickupProtocolsResponseValidator,
  erliPostingPointsResponseValidator,
  erliShippingMethodsResponseValidator,
  formatErliParcelError,
  type ErliCreateParcelItemInput,
  type ErliParcel,
  type ErliPickupProtocolsResponse,
  type ErliPostingPoint,
  type ErliSearchParcelsFilter,
  type ErliShippingMethod,
} from "../schemas/index";
import type { ErliBaseClient } from "./base-client";
import { ErliApiError, throwIfErliErrorResponse } from "./errors";

const DOCUMENT_DOWNLOAD_TIMEOUT_MS = 30_000;
const MAX_DOCUMENT_REDIRECTS = 5;

function isDisallowedIpv4(address: string): boolean {
  const parts = address.split(".").map((segment) => Number(segment));
  if (
    parts.length !== 4 ||
    parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)
  ) {
    return true;
  }
  const a = parts[0] ?? 0;
  const b = parts[1] ?? 0;
  if (a === 0 || a === 10 || a === 127 || a >= 224) {
    return true;
  }
  if (a === 100 && b >= 64 && b <= 127) {
    return true;
  }
  if (a === 169 && b === 254) {
    return true;
  }
  if (a === 172 && b >= 16 && b <= 31) {
    return true;
  }
  if (a === 192 && b === 168) {
    return true;
  }
  return false;
}

function isDisallowedIpv6(address: string): boolean {
  const lower = address.toLowerCase();
  if (lower === "::" || lower === "::1") {
    return true;
  }
  if (lower.startsWith("::ffff:")) {
    const mapped = lower.slice("::ffff:".length);
    if (isIP(mapped) === 4) {
      return isDisallowedIpv4(mapped);
    }
    const hexMatch = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(mapped);
    if (hexMatch) {
      const hi = Number.parseInt(hexMatch[1] ?? "0", 16);
      const lo = Number.parseInt(hexMatch[2] ?? "0", 16);
      const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
      return isDisallowedIpv4(ipv4);
    }
    return true;
  }
  const firstHextet = lower.split(":")[0] ?? "";
  if (/^[0-9a-f]{1,4}$/.test(firstHextet)) {
    const value = Number.parseInt(firstHextet, 16);
    // Unique local fc00::/7 (0xfc00..0xfdff) and link-local fe80::/10 (0xfe80..0xfebf)
    if ((value & 0xfe00) === 0xfc00 || (value & 0xffc0) === 0xfe80) {
      return true;
    }
  }
  return false;
}

export function isDisallowedDocumentHost(hostname: string): boolean {
  const trimmed = hostname.trim().toLowerCase();
  if (!trimmed) {
    return true;
  }
  const unwrapped =
    trimmed.startsWith("[") && trimmed.endsWith("]")
      ? trimmed.slice(1, -1)
      : trimmed;

  if (
    unwrapped === "localhost" ||
    unwrapped.endsWith(".localhost") ||
    unwrapped.endsWith(".local")
  ) {
    return true;
  }

  const ipVersion = isIP(unwrapped);
  if (ipVersion === 4) {
    return isDisallowedIpv4(unwrapped);
  }
  if (ipVersion === 6) {
    return isDisallowedIpv6(unwrapped);
  }
  return false;
}

function tryParseUrl(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

function assertSafeDocumentUrl(rawUrl: string, apiBaseUrl: string): URL {
  const parsed = tryParseUrl(rawUrl);
  if (!parsed) {
    throw new ErliApiError(
      "downloadDocumentPdf",
      400,
      "Bad Request",
      "Erli returned an invalid document URL.",
    );
  }

  const baseParsed = tryParseUrl(apiBaseUrl);
  const sameHostAsConfiguredBase =
    baseParsed !== null && parsed.origin === baseParsed.origin;

  if (parsed.protocol !== "https:" && !sameHostAsConfiguredBase) {
    throw new ErliApiError(
      "downloadDocumentPdf",
      400,
      "Bad Request",
      "Erli document URL must use HTTPS.",
    );
  }

  if (isDisallowedDocumentHost(parsed.hostname) && !sameHostAsConfiguredBase) {
    throw new ErliApiError(
      "downloadDocumentPdf",
      400,
      "Bad Request",
      "Erli document URL points to a disallowed host.",
    );
  }

  return parsed;
}

export class ErliShippingClient {
  private readonly rawFetcher: typeof fetch;

  constructor(
    private readonly base: ErliBaseClient,
    options?: { readonly fetcher?: typeof fetch },
  ) {
    this.rawFetcher = options?.fetcher ?? globalThis.fetch;
  }

  async getShippingMethods(params?: {
    readonly id?: string;
    readonly groupId?: string;
    readonly operator?: string;
    readonly cod?: boolean;
  }): Promise<readonly ErliShippingMethod[]> {
    const url = new URL(`${this.base.baseUrl}/dictionaries/shippingMethods`);
    if (params?.id) {
      url.searchParams.set("id", params.id);
    }
    if (params?.groupId) {
      url.searchParams.set("groupId", params.groupId);
    }
    if (params?.operator) {
      url.searchParams.set("operator", params.operator);
    }
    if (typeof params?.cod === "boolean") {
      url.searchParams.set("cod", String(params.cod));
    }
    const response = await this.base.fetch(url, { method: "GET" });
    await throwIfErliErrorResponse(response, "getShippingMethods");
    const raw: unknown = await response.json();
    return erliShippingMethodsResponseValidator.parse(
      raw,
      "GET /dictionaries/shippingMethods",
    );
  }

  async getPostingPoints(params?: {
    readonly id?: number;
    readonly groupId?: string;
    readonly isDefault?: true;
  }): Promise<readonly ErliPostingPoint[]> {
    const url = new URL(`${this.base.baseUrl}/shipping/postingPoints`);
    if (typeof params?.id === "number") {
      url.searchParams.set("id", String(params.id));
    }
    if (params?.groupId) {
      url.searchParams.set("groupId", params.groupId);
    }
    if (params?.isDefault === true) {
      url.searchParams.set("isDefault", "true");
    }
    const response = await this.base.fetch(url, { method: "GET" });
    await throwIfErliErrorResponse(response, "getPostingPoints");
    const raw: unknown = await response.json();
    return erliPostingPointsResponseValidator.parse(
      raw,
      "GET /shipping/postingPoints",
    );
  }

  async createParcels(
    items: readonly ErliCreateParcelItemInput[],
  ): Promise<readonly ErliParcel[]> {
    const response = await this.base.fetch(
      `${this.base.baseUrl}/shipping/parcels/`,
      {
        method: "POST",
        body: JSON.stringify(items),
      },
    );
    await throwIfErliErrorResponse(response, "createParcels");
    const raw: unknown = await response.json();
    const parcels = erliParcelArrayValidator.parse(
      raw,
      "POST /shipping/parcels/",
    );

    const errors: string[] = [];
    const createdIds: number[] = [];
    for (const parcel of parcels) {
      if (parcel.errors && parcel.errors.length > 0) {
        for (const err of parcel.errors) {
          errors.push(formatErliParcelError(err.errorCode, err.errorMessage));
        }
      } else if (typeof parcel.id !== "number") {
        errors.push("Erli did not return a parcel ID for a created shipment.");
      } else {
        createdIds.push(parcel.id);
      }
    }

    if (errors.length > 0) {
      if (createdIds.length > 0) {
        for (const parcelId of createdIds) {
          try {
            await this.cancelParcel(String(parcelId));
          } catch {
            // Best-effort cleanup of partially created parcels in a failed batch.
          }
        }
      }
      throw new ErliApiError(
        "createParcels",
        422,
        "Unprocessable Entity",
        errors.join(" "),
      );
    }

    return parcels;
  }

  async searchParcels(
    filter: ErliSearchParcelsFilter,
  ): Promise<readonly ErliParcel[]> {
    const response = await this.base.fetch(
      `${this.base.baseUrl}/shipping/parcels/_search`,
      {
        method: "POST",
        body: JSON.stringify({ filter }),
      },
    );
    await throwIfErliErrorResponse(response, "searchParcels");
    const raw: unknown = await response.json();
    return erliParcelArrayValidator.parse(
      raw,
      "POST /shipping/parcels/_search",
    );
  }

  async getParcel(parcelId: string): Promise<ErliParcel> {
    const response = await this.base.fetch(
      `${this.base.baseUrl}/shipping/parcels/${encodeURIComponent(parcelId)}`,
      { method: "GET" },
    );
    await throwIfErliErrorResponse(response, "getParcel");
    const raw: unknown = await response.json();
    return erliParcelValidator.parse(raw, `GET /shipping/parcels/${parcelId}`);
  }

  async cancelParcel(parcelId: string): Promise<ErliParcel> {
    const response = await this.base.fetch(
      `${this.base.baseUrl}/shipping/parcels/${encodeURIComponent(parcelId)}`,
      { method: "DELETE" },
    );
    await throwIfErliErrorResponse(response, "cancelParcel");
    const raw: unknown = await response.json();
    return erliParcelValidator.parse(
      raw,
      `DELETE /shipping/parcels/${parcelId}`,
    );
  }

  async getPickupProtocols(
    parcelIds: readonly string[],
  ): Promise<ErliPickupProtocolsResponse> {
    const joined = parcelIds.map((id) => id.trim()).join(",");
    const url = new URL(`${this.base.baseUrl}/shipping/pickupProtocols`);
    url.searchParams.set("parcelIds", joined);
    const response = await this.base.fetch(url, { method: "GET" });
    await throwIfErliErrorResponse(response, "getPickupProtocols");
    const raw: unknown = await response.json();
    return erliPickupProtocolsResponseValidator.parse(
      raw,
      "GET /shipping/pickupProtocols",
    );
  }

  async downloadDocumentPdf(rawUrl: string): Promise<Buffer> {
    const baseUrl = tryParseUrl(this.base.baseUrl);
    let currentUrl = assertSafeDocumentUrl(rawUrl, this.base.baseUrl);

    for (
      let redirects = 0;
      redirects <= MAX_DOCUMENT_REDIRECTS;
      redirects += 1
    ) {
      const sameOriginAsApi =
        baseUrl !== null && currentUrl.origin === baseUrl.origin;
      const controller = new AbortController();
      const timeout = setTimeout(
        () => controller.abort(),
        DOCUMENT_DOWNLOAD_TIMEOUT_MS,
      );
      try {
        const response = sameOriginAsApi
          ? await this.base.fetch(currentUrl, {
              method: "GET",
              headers: { Accept: "application/pdf" },
              redirect: "manual",
              signal: controller.signal,
            })
          : await this.rawFetcher(currentUrl, {
              method: "GET",
              headers: { Accept: "application/pdf" },
              redirect: "manual",
              signal: controller.signal,
            });

        if (response.status >= 300 && response.status < 400) {
          const location = response.headers.get("location")?.trim();
          if (!location) {
            throw new ErliApiError(
              "downloadDocumentPdf",
              502,
              "Bad Gateway",
              "Erli document redirect response is missing a Location header.",
            );
          }
          if (redirects === MAX_DOCUMENT_REDIRECTS) {
            throw new ErliApiError(
              "downloadDocumentPdf",
              502,
              "Bad Gateway",
              "Erli document download exceeded maximum redirect limit.",
            );
          }
          const nextTarget = new URL(location, currentUrl).toString();
          currentUrl = assertSafeDocumentUrl(nextTarget, this.base.baseUrl);
          continue;
        }

        await throwIfErliErrorResponse(response, "downloadDocumentPdf");
        const arrayBuffer = await response.arrayBuffer();
        return Buffer.from(arrayBuffer);
      } finally {
        clearTimeout(timeout);
      }
    }

    throw new ErliApiError(
      "downloadDocumentPdf",
      502,
      "Bad Gateway",
      "Erli document download exceeded maximum redirect limit.",
    );
  }
}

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

function isPrivateOrLoopbackHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (lower === "localhost" || lower === "::1" || lower === "[::1]") {
    return true;
  }
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(lower);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (a === 127 || a === 10 || a === 0) {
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
  }
  return lower.startsWith("fc") || lower.startsWith("fd");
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

  if (isPrivateOrLoopbackHost(parsed.hostname) && !sameHostAsConfiguredBase) {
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
    for (const parcel of parcels) {
      if (parcel.errors && parcel.errors.length > 0) {
        for (const err of parcel.errors) {
          errors.push(formatErliParcelError(err.errorCode, err.errorMessage));
        }
      } else if (typeof parcel.id !== "number") {
        errors.push("Erli did not return a parcel ID for a created shipment.");
      }
    }

    if (errors.length > 0) {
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
    const safeUrl = assertSafeDocumentUrl(rawUrl, this.base.baseUrl);
    const baseUrl = tryParseUrl(this.base.baseUrl);
    const sameOriginAsApi =
      baseUrl !== null && safeUrl.origin === baseUrl.origin;
    const response = sameOriginAsApi
      ? await this.base.fetch(safeUrl, {
          method: "GET",
          headers: { Accept: "application/pdf" },
        })
      : await this.rawFetcher(safeUrl, {
          method: "GET",
          headers: { Accept: "application/pdf" },
        });
    await throwIfErliErrorResponse(response, "downloadDocumentPdf");
    const arrayBuffer = await response.arrayBuffer();
    return Buffer.from(arrayBuffer);
  }
}

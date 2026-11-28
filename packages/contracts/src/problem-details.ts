import { Type, type Static } from "@sinclair/typebox";

export const InvalidParamSchema = Type.Object(
  {
    name: Type.String(),
    reason: Type.String(),
  },
  { additionalProperties: false },
);
export type InvalidParam = Static<typeof InvalidParamSchema>;

export const ProblemDetailsSchema = Type.Object(
  {
    type: Type.String({ format: "uri" }),
    title: Type.String(),
    status: Type.Integer(),
    detail: Type.Optional(Type.String()),
    instance: Type.Optional(Type.String()),
    correlationId: Type.Optional(Type.String()),
    invalidParams: Type.Optional(Type.Array(InvalidParamSchema)),
  },
  { additionalProperties: false },
);
export type ProblemDetails = Static<typeof ProblemDetailsSchema>;

export const PROBLEM_TYPES = {
  BAD_REQUEST: "urn:problem-type:bad-request",
  VALIDATION_ERROR: "urn:problem-type:validation-error",
  UNAUTHORIZED: "urn:problem-type:unauthorized",
  FORBIDDEN: "urn:problem-type:forbidden",
  USER_IDENTITY_REQUIRED: "urn:problem-type:user-identity-required",
  NOT_FOUND: "urn:problem-type:not-found",
  METHOD_NOT_ALLOWED: "urn:problem-type:method-not-allowed",
  CONFLICT: "urn:problem-type:conflict",
  UNPROCESSABLE_ENTITY: "urn:problem-type:unprocessable-entity",
  TOO_MANY_REQUESTS: "urn:problem-type:too-many-requests",
  INTERNAL_SERVER_ERROR: "urn:problem-type:internal-server-error",
  BAD_GATEWAY: "urn:problem-type:bad-gateway",
  SERVICE_UNAVAILABLE: "urn:problem-type:service-unavailable",
  GATEWAY_TIMEOUT: "urn:problem-type:gateway-timeout",
} as const;

const STATUS_TO_PROBLEM_TYPE: Readonly<Record<number, string>> = {
  400: PROBLEM_TYPES.BAD_REQUEST,
  401: PROBLEM_TYPES.UNAUTHORIZED,
  403: PROBLEM_TYPES.FORBIDDEN,
  404: PROBLEM_TYPES.NOT_FOUND,
  405: PROBLEM_TYPES.METHOD_NOT_ALLOWED,
  409: PROBLEM_TYPES.CONFLICT,
  422: PROBLEM_TYPES.UNPROCESSABLE_ENTITY,
  429: PROBLEM_TYPES.TOO_MANY_REQUESTS,
  500: PROBLEM_TYPES.INTERNAL_SERVER_ERROR,
  502: PROBLEM_TYPES.BAD_GATEWAY,
  503: PROBLEM_TYPES.SERVICE_UNAVAILABLE,
  504: PROBLEM_TYPES.GATEWAY_TIMEOUT,
};

export function resolveProblemType(slug: string, baseUri?: string): string {
  if (baseUri && baseUri.length > 0) {
    const trimmed = baseUri.replace(/\/+$/, "");
    return `${trimmed}/problems/${slug}`;
  }
  return `urn:problem-type:${slug}`;
}

export interface CreateProblemDetailsOptions {
  readonly status: number;
  readonly title: string;
  readonly detail: string;
  readonly type?: string;
  readonly instance?: string;
  readonly invalidParams?: readonly InvalidParam[];
  readonly correlationId?: string;
}

export function createProblemDetails(
  options: CreateProblemDetailsOptions,
): ProblemDetails {
  const resolvedType =
    options.type ??
    STATUS_TO_PROBLEM_TYPE[options.status] ??
    PROBLEM_TYPES.INTERNAL_SERVER_ERROR;

  return {
    type: resolvedType,
    title: options.title,
    status: options.status,
    detail: options.detail,
    ...(options.instance ? { instance: options.instance } : {}),
    ...(options.invalidParams && options.invalidParams.length > 0
      ? { invalidParams: [...options.invalidParams] }
      : {}),
    ...(options.correlationId ? { correlationId: options.correlationId } : {}),
  };
}

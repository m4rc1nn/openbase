export interface InvalidParam {
  name: string;
  reason: string;
}

export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  detail: string;
  instance?: string;
  invalidParams?: InvalidParam[];
  correlationId?: string;
}

export const PROBLEM_TYPES = {
  BAD_REQUEST: "urn:problem-type:bad-request",
  VALIDATION_ERROR: "urn:problem-type:validation-error",
  UNAUTHORIZED: "urn:problem-type:unauthorized",
  FORBIDDEN: "urn:problem-type:forbidden",
  NOT_FOUND: "urn:problem-type:not-found",
  CONFLICT: "urn:problem-type:conflict",
  UNPROCESSABLE_ENTITY: "urn:problem-type:unprocessable-entity",
  TOO_MANY_REQUESTS: "urn:problem-type:too-many-requests",
  INTERNAL_SERVER_ERROR: "urn:problem-type:internal-server-error",
  SERVICE_UNAVAILABLE: "urn:problem-type:service-unavailable",
} as const;

export function resolveProblemType(slug: string, baseUri?: string): string {
  if (baseUri && baseUri.length > 0) {
    const trimmed = baseUri.replace(/\/+$/, "");
    return `${trimmed}/problems/${slug}`;
  }
  return `urn:problem-type:${slug}`;
}

export function createProblemDetails(options: {
  status: number;
  title: string;
  detail: string;
  type?: string;
  instance?: string;
  invalidParams?: InvalidParam[];
  correlationId?: string;
}): ProblemDetails {
  const defaultType =
    options.type ||
    Object.values(PROBLEM_TYPES).find((t) =>
      t.includes(options.status.toString()),
    ) ||
    PROBLEM_TYPES.INTERNAL_SERVER_ERROR;

  return {
    type: defaultType,
    title: options.title,
    status: options.status,
    detail: options.detail,
    ...(options.instance ? { instance: options.instance } : {}),
    ...(options.invalidParams && options.invalidParams.length > 0
      ? { invalidParams: options.invalidParams }
      : {}),
    ...(options.correlationId ? { correlationId: options.correlationId } : {}),
  };
}

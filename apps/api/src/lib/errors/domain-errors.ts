import { PROBLEM_TYPES } from "./problem-details";

export class DomainError extends Error {
  readonly statusCode: number;
  readonly type: string;
  readonly title: string;

  constructor(options: {
    statusCode: number;
    type: string;
    title: string;
    detail: string;
  }) {
    super(options.detail);
    this.name = "DomainError";
    this.statusCode = options.statusCode;
    this.type = options.type;
    this.title = options.title;
  }
}

export class BadRequestError extends DomainError {
  constructor(detail: string) {
    super({
      statusCode: 400,
      type: PROBLEM_TYPES.BAD_REQUEST,
      title: "Bad Request",
      detail,
    });
    this.name = "BadRequestError";
  }
}

export class UnauthorizedError extends DomainError {
  constructor(detail: string) {
    super({
      statusCode: 401,
      type: PROBLEM_TYPES.UNAUTHORIZED,
      title: "Unauthorized",
      detail,
    });
    this.name = "UnauthorizedError";
  }
}

export class ForbiddenError extends DomainError {
  constructor(detail: string, type: string = PROBLEM_TYPES.FORBIDDEN) {
    super({
      statusCode: 403,
      type,
      title: "Forbidden",
      detail,
    });
    this.name = "ForbiddenError";
  }
}

export class NotFoundError extends DomainError {
  constructor(detail: string) {
    super({
      statusCode: 404,
      type: PROBLEM_TYPES.NOT_FOUND,
      title: "Not Found",
      detail,
    });
    this.name = "NotFoundError";
  }
}

export class ConflictError extends DomainError {
  constructor(detail: string) {
    super({
      statusCode: 409,
      type: PROBLEM_TYPES.CONFLICT,
      title: "Conflict",
      detail,
    });
    this.name = "ConflictError";
  }
}

export class GoneError extends DomainError {
  constructor(detail: string, type: string = PROBLEM_TYPES.GONE) {
    super({
      statusCode: 410,
      type,
      title: "Gone",
      detail,
    });
    this.name = "GoneError";
  }
}

export class TooManyRequestsError extends DomainError {
  constructor(detail: string) {
    super({
      statusCode: 429,
      type: PROBLEM_TYPES.TOO_MANY_REQUESTS,
      title: "Too Many Requests",
      detail,
    });
    this.name = "TooManyRequestsError";
  }
}

export class UnprocessableEntityError extends DomainError {
  constructor(detail: string) {
    super({
      statusCode: 422,
      type: PROBLEM_TYPES.UNPROCESSABLE_ENTITY,
      title: "Unprocessable Entity",
      detail,
    });
    this.name = "UnprocessableEntityError";
  }
}

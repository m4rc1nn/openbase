import { TypeCompiler, type TypeCheck } from "@sinclair/typebox/compiler";
import type { TSchema, Static } from "@sinclair/typebox";

/**
 * Deterministic validation failure raised when an external API payload fails
 * TypeBox boundary validation. Activities translate this into a non-retryable
 * Temporal ApplicationFailure so malformed schemas fail fast instead of
 * exhausting retry backoffs.
 */
export class SchemaValidationError extends Error {
  readonly context: string;
  readonly path: string;
  readonly detail: string;

  constructor(context: string, path: string, detail: string) {
    super(`Validation failed for ${context}: ${detail}`);
    this.name = "SchemaValidationError";
    this.context = context;
    this.path = path;
    this.detail = detail;
  }
}

export interface SchemaValidator<T extends TSchema> {
  readonly schema: T;
  check(value: unknown): value is Static<T>;
  assert(value: unknown, context?: string): asserts value is Static<T>;
  parse(value: unknown, context?: string): Static<T>;
}

export function createSchemaValidator<T extends TSchema>(
  schema: T,
): SchemaValidator<T> {
  const compiled: TypeCheck<T> = TypeCompiler.Compile(schema);

  const throwValidationError = (value: unknown, context: string): never => {
    const firstError = compiled.Errors(value).First();
    const path = firstError?.path || "/";
    const detail = firstError
      ? `${path}: ${firstError.message}`
      : "Schema validation failed";
    throw new SchemaValidationError(context, path, detail);
  };

  return {
    schema,
    check(value: unknown): value is Static<T> {
      return compiled.Check(value);
    },
    assert(value: unknown, context = "Payload"): asserts value is Static<T> {
      if (!compiled.Check(value)) {
        throwValidationError(value, context);
      }
    },
    parse(value: unknown, context = "Payload"): Static<T> {
      if (!compiled.Check(value)) {
        throwValidationError(value, context);
      }
      return value;
    },
  };
}

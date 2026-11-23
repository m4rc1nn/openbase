import { TypeCompiler, type TypeCheck } from "@sinclair/typebox/compiler";
import type { TSchema, Static } from "@sinclair/typebox";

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

  return {
    schema,
    check(value: unknown): value is Static<T> {
      return compiled.Check(value);
    },
    assert(value: unknown, context = "Payload"): asserts value is Static<T> {
      if (!compiled.Check(value)) {
        const firstError = compiled.Errors(value).First();
        const detail = firstError
          ? `${firstError.path || "/"}: ${firstError.message}`
          : "Schema validation failed";
        throw new Error(`Validation failed for ${context}: ${detail}`);
      }
    },
    parse(value: unknown, context = "Payload"): Static<T> {
      if (!compiled.Check(value)) {
        const firstError = compiled.Errors(value).First();
        const detail = firstError
          ? `${firstError.path || "/"}: ${firstError.message}`
          : "Schema validation failed";
        throw new Error(`Validation failed for ${context}: ${detail}`);
      }
      return value;
    },
  };
}

import { Type, type Static } from "@sinclair/typebox";
import { AddressSchema } from "./orders";
const id = Type.String({ format: "uuid" });
const amount = Type.Integer({ minimum: 0, maximum: 999999999 });
const label = Type.String({ pattern: "\\S", maxLength: 200 });
export const ManualOrderSchema = Type.Object(
  {
    requestId: id,
    address: Type.Object(
      {
        ...AddressSchema.properties,
        name: label,
        street: label,
        buildingNumber: label,
        postalCode: label,
        city: label,
        countryCode: Type.String({ pattern: "^[A-Z]{2}$" }),
        email: Type.String({ format: "email", maxLength: 254 }),
      },
      { additionalProperties: false },
    ),
    deliveryMethod: label,
    deliveryCents: amount,
    notes: Type.String({ maxLength: 2000 }),
    payment: Type.Union([
      Type.Literal("transfer"),
      Type.Literal("cash"),
      Type.Literal("card"),
      Type.Literal("cod"),
    ]),
    paid: Type.Boolean(),
    items: Type.Array(
      Type.Object(
        {
          id,
          quantity: Type.Integer({ minimum: 1, maximum: 100000 }),
          priceCents: amount,
        },
        { additionalProperties: false },
      ),
      { minItems: 1, maxItems: 500 },
    ),
  },
  { additionalProperties: false },
);
export type ManualOrder = Static<typeof ManualOrderSchema>;
export const CountSchema = Type.Object(
  {
    scope: Type.Union([Type.Literal("full"), Type.Literal("partial")]),
    id: Type.Optional(id),
    revision: Type.Integer({ minimum: 0 }),
    post: Type.Boolean(),
    lines: Type.Array(
      Type.Object(
        {
          id,
          version: amount,
          onHand: Type.Integer(),
          // A single nullable schema prevents coercion of an uncounted line to zero.
          count: Type.Unsafe<number | null>({
            type: ["integer", "null"],
            minimum: 0,
            maximum: 999999999,
          }),
        },
        { additionalProperties: false },
      ),
      { minItems: 1 },
    ),
  },
  { additionalProperties: false },
);
export type CountInput = Static<typeof CountSchema>;
export type CountLine = CountInput["lines"][number] & {
  name: string;
  sku: string;
  ean: string | null;
};
export type CountSheet = {
  id: string;
  scope: CountInput["scope"];
  revision: number;
  updatedAt: string;
  postedAt: string | null;
  lines: CountLine[];
};
export type StockChoice = Omit<CountLine, "count"> & {
  sellable: number;
  priceCents: number;
  currency: string;
};

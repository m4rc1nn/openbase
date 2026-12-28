import type { Order } from "@openbase/contracts";

export interface InvoiceResult {
  invoiceId: string;
  invoiceNumber: string;
  pdfBufferBase64: string;
}

export interface InvoiceAdapter {
  readonly id: string;
  readonly name: string;

  validateCredentials(credentials: Record<string, unknown>): Promise<boolean>;

  createInvoice(
    credentials: Record<string, unknown>,
    order: Order,
  ): Promise<InvoiceResult>;

  destroy?(): void;
}

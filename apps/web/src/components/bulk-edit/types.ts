import type { ReactNode } from "react";

export interface BulkEditRowConflict {
  readonly message: string;
  readonly serverSummary: string;
  readonly onApplyServer: () => void;
}

export interface BulkEditCellContext<TRow, TDraft> {
  readonly row: TRow;
  readonly rowId: string;
  readonly rowIndex: number;
  readonly draft: TDraft;
  readonly isDirty: boolean;
  readonly errorMessage?: string;
  readonly onKeyDown: (event: React.KeyboardEvent<HTMLElement>) => void;
  readonly onPaste: (event: React.ClipboardEvent<HTMLElement>) => void;
}

export interface BulkEditFieldDef<TRow, TDraft> {
  readonly id: string;
  readonly label: string;
  readonly widthClass?: string;
  readonly hidden?: boolean;
  readonly readOnly?: boolean;
  readonly supportsPaste?: boolean;
  readonly isFieldDirty: (draft: TDraft, row: TRow) => boolean;
  readonly getFieldError?: (rowId: string) => string | undefined;
  readonly renderCell: (ctx: BulkEditCellContext<TRow, TDraft>) => ReactNode;
}

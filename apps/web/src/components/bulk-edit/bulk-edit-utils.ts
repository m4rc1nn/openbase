import { MAX_BULK_EDIT_SAVE_CHUNK } from "@openbase/contracts";

export function omitKey<T>(
  record: Record<string, T>,
  keyToRemove: string,
): Record<string, T> {
  return Object.fromEntries(
    Object.entries(record).filter(([key]) => key !== keyToRemove),
  );
}

export function createBulkEditAttemptId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export interface ChunkedBulkSaveResponse<TResult> {
  readonly updatedCount: number;
  readonly conflictCount: number;
  readonly errorCount: number;
  readonly results: readonly TResult[];
}

export async function runChunkedBulkSave<TInput, TResult>(params: {
  readonly items: readonly TInput[];
  readonly keyPrefix: string;
  readonly attemptId?: string;
  readonly saveChunk: (
    chunk: readonly TInput[],
    idempotencyKey: string,
  ) => Promise<ChunkedBulkSaveResponse<TResult>>;
  readonly onProgress?: (completed: number) => void;
}): Promise<{
  readonly updatedCount: number;
  readonly conflictCount: number;
  readonly errorCount: number;
  readonly results: TResult[];
}> {
  const attemptId = params.attemptId ?? createBulkEditAttemptId();
  let updatedCount = 0;
  let conflictCount = 0;
  let errorCount = 0;
  const results: TResult[] = [];

  for (let i = 0; i < params.items.length; i += MAX_BULK_EDIT_SAVE_CHUNK) {
    const chunk = params.items.slice(i, i + MAX_BULK_EDIT_SAVE_CHUNK);
    const res = await params.saveChunk(
      chunk,
      `${attemptId}:${params.keyPrefix}:${i}`,
    );
    updatedCount += res.updatedCount;
    conflictCount += res.conflictCount;
    errorCount += res.errorCount;
    results.push(...res.results);
    params.onProgress?.(Math.min(params.items.length, i + chunk.length));
  }

  return { updatedCount, conflictCount, errorCount, results };
}

export function notifyBulkEditResult(
  toast: {
    readonly success: (title: string, description?: string) => void;
    readonly warning: (title: string, description?: string) => void;
  },
  title: string,
  description: string,
  counts: { readonly conflictCount: number; readonly errorCount: number },
): void {
  if (counts.conflictCount > 0 || counts.errorCount > 0) {
    toast.warning(title, description);
  } else {
    toast.success(title, description);
  }
}

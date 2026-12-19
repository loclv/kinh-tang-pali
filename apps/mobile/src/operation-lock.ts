export interface OperationLock {
  current: boolean;
}

/** Keep async native file operations exclusive even if two taps arrive together. */
export async function runExclusiveOperation(
  lock: OperationLock,
  setBusy: (busy: boolean) => void,
  operation: () => Promise<void>,
): Promise<void> {
  if (lock.current) return;
  lock.current = true;
  setBusy(true);
  try { await operation(); }
  finally {
    lock.current = false;
    setBusy(false);
  }
}

/** Defer an audio start while import/export owns the local progress store. */
export async function runIfUnlocked<T>(lock: OperationLock, operation: () => Promise<T>): Promise<T | undefined> {
  if (lock.current) return undefined;
  return operation();
}

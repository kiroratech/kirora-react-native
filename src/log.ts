let logsErrors = true;

/** Follows the newest client's `logLevel`, for what logs without a client of its own: the components. */
export function setErrorLogging(on: boolean): void {
  logsErrors = on;
}

/** Logs `message`, unless the newest client has `logLevel: 'none'`. */
export function logError(message: string): void {
  if (logsErrors) writeError(message);
}

/** Every error the package logs ends here; the caller has checked the `logLevel`. */
export function writeError(message: string, cause?: unknown): void {
  console.error(`[Kirora] ${message}`, cause ?? '');
}

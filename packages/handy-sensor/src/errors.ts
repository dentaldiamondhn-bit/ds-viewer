/** Structured aborts: classification never depends on free-form device messages. */
export class UserAbortError extends Error {
  constructor(message = 'aborted', cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = 'UserAbortError';
  }
}

/** A bulk transfer exceeded its deadline; the device may still be mid-command. */
export class TransferTimeoutError extends Error {
  constructor(message = 'bulk transfer timed out (abort recovery)', cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = 'TransferTimeoutError';
  }
}

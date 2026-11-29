// Errors shared by every place a vault file can live (a folder on the PC, Google Drive, ...).

/** The file changed since this device last read it. Nothing was written. */
export class ConflictError extends Error {
  constructor(message = 'Het bestand is ondertussen op een ander apparaat gewijzigd.') {
    super(message);
    this.name = 'ConflictError';
  }
}

/**
 * Something other than a conflict went wrong. `code` is stable for the interface:
 *  'auth' (log in again), 'offline' (no connection), 'gone' (the file was removed), 'denied' (no permission), 'failed'.
 */
export class StorageError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'StorageError';
    this.code = code;
  }
}

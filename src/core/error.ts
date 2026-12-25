// The file is not what it should be, or not one that can be opened. `reason` says which, for the application to act on:
// ask for the password, or tell the user. Whatever is wrong with a file, reading it throws one of these and nothing else.
export class DocumentError extends Error {
  override name = 'DocumentError';
  readonly reason: 'damaged' | 'unsupported' | 'password';

  constructor(reason: DocumentError['reason'], message: string, options?: ErrorOptions) {
    super(message, options);
    this.reason = reason;
  }
}

// What the parsers of one kind of container or markup throw.
export class DamagedError extends DocumentError {
  constructor(message: string, options?: ErrorOptions) {
    super('damaged', message, options);
  }
}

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

// For commands, what they are to change has to be there: a style, a layout, a comment. Where nothing can be done with what is
// selected they do nothing, but not when they are called for something that is not there.
export function thereIs<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new RangeError(`There is no ${what}`);
  return value;
}

// What the parsers of one kind of container or markup throw.
export class DamagedError extends DocumentError {
  constructor(message: string, options?: ErrorOptions) {
    super('damaged', message, options);
  }
}

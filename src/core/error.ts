// The file is not what it should be, or not one that can be opened. `reason` says which, for the application to act on:
// ask for the password, or tell the user. Whatever is wrong with a file, reading it throws one of these and nothing else.
// 'large': there is nothing wrong with it, but it has more in it than `setLimits` lets a file have.
export class DocumentError extends Error {
  override name = 'DocumentError';
  readonly reason: 'damaged' | 'unsupported' | 'password' | 'large';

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

// A file has more of something than it may have in all. It is not a DocumentError, for where a part is damaged reading goes on
// without it, and a workbook that is saved without its largest sheet has lost it: so this ends the reading. `openFile` says it as
// a DocumentError.
export class TooLarge extends Error {
  override name = 'TooLarge';
}

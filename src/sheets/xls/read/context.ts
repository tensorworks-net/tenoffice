// What the parts of the reader share: the version of the file, how it writes text, and where warnings go.
import { DocumentError } from '../../../core/error.ts';
import type { Reader } from '../../biff/bytes.ts';
import type { Records } from '../records.ts';
import type { TextFormat } from '../text.ts';

export type Biff = 2 | 3 | 4 | 5 | 8;      // Excel 2 to 4 have a format each, 5 and 95 share one, as do 97 to 2003 and later

export interface Context {
  biff: Biff;
  text: TextFormat;
  readonly warn: (message: string, where?: string) => void;
}

// What to do with records, by their number.
export type Handlers = Readonly<Record<number, (reader: Reader, records: Records) => void>>;

// Hands a record to who wants it. One that is damaged is left out, and the file goes on.
export function handle(records: Records, handlers: Handlers, context: Context, where?: string): boolean {
  const handler = handlers[records.type];
  if (!handler) return false;
  const { number } = records;
  attempt(context, `Record 0x${number.toString(16)} is damaged`, where, () => handler(records.reader(), records));
  return true;
}

// Does something that data of the wrong size or content can make fail.
export function attempt<T>(context: Context, message: string, where: string | undefined, act: () => T): T | undefined {
  try {
    return act();
  } catch (error) {
    if (!(error instanceof RangeError || error instanceof DocumentError)) throw error;
    context.warn(message, where);
    return undefined;
  }
}

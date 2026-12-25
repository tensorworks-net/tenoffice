// Documents with a password, as Word 2002 and 2003 write them ([MS-DOC] 2.2.6.3). What is in the document is encrypted, and
// so are its properties, which move into a stream of their own.
import type { newRc4 } from '../../core/package/crypto/binary.ts';
import type { Streams } from './characters.ts';

export type Lock = ReturnType<typeof newRc4>;

const BLOCK = 512, PLAIN = 68;             // so much of the document's stream stays as it is, for a reader to see that it is one
export const HIDDEN_PROPERTIES = 'encryption';

// The table stream has to begin with the header of the lock.
export function lockStreams({ main, table, data }: Streams, { cipher, header }: Lock): Streams {
  const lockedMain = cipher.stream(main, BLOCK), lockedTable = cipher.stream(table, BLOCK);
  lockedMain.set(main.subarray(0, PLAIN));
  lockedTable.set(header);
  return { main: lockedMain, table: lockedTable, data: cipher.stream(data, BLOCK) };
}

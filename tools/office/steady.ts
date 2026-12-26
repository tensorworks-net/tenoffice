// Import this before anything else: numbers by chance are the same each time then, and so are the ids of what the examples insert.
// Otherwise nobody could see which files are written differently than before.
import files from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

let state = 1;
const next = (): number => (state = (state * 48271) % 2147483647) / 2147483647;
Math.random = next;
crypto.getRandomValues = <T extends ArrayBufferView | null>(array: T): T => {
  if (array) { const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength); for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(next() * 256); }
  return array;
};
crypto.randomUUID = () => { const hex = Array.from({ length: 32 }, () => Math.floor(next() * 16).toString(16)).join(''); return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20)}`; };

// Pictures are read at once, for otherwise the one that comes first takes the next number.
files.promises.readFile = (async (...what: Parameters<typeof files.readFileSync>) => files.readFileSync(...what)) as typeof files.promises.readFile;
syncBuiltinESMExports();

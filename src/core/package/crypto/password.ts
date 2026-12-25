// What the encryption schemes of office files have in common about passwords.
import { DocumentError } from '../../error.ts';
import { concat as join } from '../bytes.ts';

// Office encrypts with these when it wants a file to be protected but not to ask: Excel for workbooks that may not be
// changed, PowerPoint for presentations with a password for changing them.
export const EXCEL_DEFAULT = 'VelvetSweatshop', POWERPOINT_DEFAULT = '/01Hannes Ruescher/01';

// What opens with the password, or without one with those that everybody knows. `open` gives undefined for a wrong one.
export function unlock<T>(password: string | undefined, defaults: readonly string[], open: (password: string) => T | undefined): T {
  for (const candidate of password === undefined ? defaults : [password]) {
    const opened = open(candidate);
    if (opened !== undefined) return opened;
  }
  throw wrongPassword(password);
}

export const wrongPassword = (password: string | undefined): DocumentError =>
  new DocumentError('password', password === undefined ? 'The file is protected with a password' : 'The password is wrong');

export const unknownWay = (way: string): DocumentError => new DocumentError('unsupported', `The file is encrypted in a way that is not supported (${way})`);

export function utf16(text: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(text.length * 2), view = new DataView(out.buffer);
  for (let i = 0; i < text.length; i++) view.setUint16(i * 2, text.charCodeAt(i), true);
  return out;
}

export function uint32(value: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value, true);
  return out;
}

export const concat = (...parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> => join(parts);

export const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((byte, i) => byte === b[i]);

export const random = (length: number): Uint8Array<ArrayBuffer> => crypto.getRandomValues(new Uint8Array(length));

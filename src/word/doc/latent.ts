// How Word lists its own styles that are not in the file ([MS-DOC] 2.9.275): four bytes each, by their number, for which
// .docx says how most are and names the others.
import type { Reader } from '../../core/image/reader.ts';
import { Bytes } from './bytes.ts';
import { STYLE_NAMES } from './style-names.ts';

const WORDS = [
  ['locked', 'defLockedState', 0, 1], ['uiPriority', 'defUIPriority', 4, 0xfff], ['semiHidden', 'defSemiHidden', 1, 1], ['unhideWhenUsed', 'defUnhideWhenUsed', 2, 1],
  ['qFormat', 'defQFormat', 3, 1],
] as const;
const SIZE = 4;
// Word 2003 had these many.
const FEWEST = 156;

export function readLatent(info: Reader, count: number): string | undefined {
  if (info.u16() !== SIZE) return undefined;
  const all = info.list(Math.min(count, Math.floor(info.left / SIZE)), SIZE, (reader) => reader.u32() & 0xffff), counts = new Map<number, number>();
  for (const bits of all) counts.set(bits, (counts.get(bits) ?? 0) + 1);
  const usual = [...counts].reduce<readonly [number, number]>((most, entry) => (entry[1] > most[1] ? entry : most), [0, 0])[0];
  const attributes = (bits: number, isAll: boolean): string => WORDS.flatMap(([word, general, shift, mask]) => {
    const value = (bits >> shift) & mask;
    return isAll ? [` w:${general}="${value}"`] : value === ((usual >> shift) & mask) ? [] : [` w:${word}="${value}"`];
  }).join('');
  const exceptions = all.flatMap((bits, number) => (bits === usual || !STYLE_NAMES[number] ? [] : [`<w:lsdException w:name="${STYLE_NAMES[number]}"${attributes(bits, false)}/>`]));
  return `<w:latentStyles${attributes(usual, true)} w:count="${all.length}">${exceptions.join('')}</w:latentStyles>`;
}

export function writeLatent(latent: string | undefined): { readonly count: number; readonly data: Uint8Array } {
  const [head = '', ...exceptions] = latent?.match(/<w:(?:latentStyles|lsdException)\b[^<>]*>/g) ?? [];
  const bitsOf = (tag: string, name: 0 | 1, usual: number): number => WORDS.reduce((bits, word) => {
    const [, , shift, mask] = word, value = new RegExp(`\\bw:${word[name]}="([^"]*)"`).exec(tag)?.[1];
    return value === undefined ? bits : (bits & ~(mask << shift)) | (((/^(true|on)$/.test(value) ? 1 : Number.parseInt(value, 10) || 0) & mask) << shift);
  }, usual);
  const usual = bitsOf(head, 1, 0), known = new Map(exceptions.map((tag) => [(/\bw:name="([^"]*)"/.exec(tag)?.[1] ?? '').toLowerCase(), bitsOf(tag, 0, usual)]));
  const count = Math.max(FEWEST, Math.min(0xfff, Number(/w:count="(\d+)"/.exec(head)?.[1] ?? 0)));
  const data = new Bytes().u16(SIZE);
  for (let i = 0; i < count; i++) data.u32(known.get((STYLE_NAMES[i] ?? '').toLowerCase()) ?? usual);
  return { count, data: data.take() };
}

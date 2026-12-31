// PowerPoint uses the Windows kern table even in faces with other GPOS adjustments, such as Aptos and Segoe UI.
// The first digit of each number has the lowest five bits. Bit 5 tells whether there is another digit.
import { entryOf } from '../entries.ts';
import { DIGITS, KERN_STEPS, roundKern } from './office-characters.ts';
import { SLIDE_PAIRED as PAIRED } from './office-pairs.ts';
import { SLIDE_KERNING } from './slide-kerning-data.ts';

const stride = PAIRED.length + 1;           // row and column zero for characters outside the table
const place = new Uint8Array(1 + Math.max(...Array.from(PAIRED, (c) => c.charCodeAt(0))));
for (let i = 0; i < PAIRED.length; i++) place[PAIRED.charCodeAt(i)] = i + 1;

export type SlideAdjustment = (text: string, steps: number) => number;
const none: SlideAdjustment = () => 0;

export function readSlideKerning(data: string): SlideAdjustment {
  if (!data || data === '.') return none;
  let i = 0;
  const read = (): number => {
    let value = 0, shift = 0, part: number;
    do {
      part = DIGITS.indexOf(data[i++]!);
      value |= (part & 31) << shift;
      shift += 5;
    } while (part >= 32);
    return value;
  };
  const pairs = new Int16Array(stride * stride);
  let next = 0;
  while (i < data.length) {
    next += read();
    const row = Math.floor(next / PAIRED.length) + 1, col = next % PAIRED.length + 1, signed = read();
    pairs[row * stride + col] = (signed >>> 1) ^ -(signed & 1);
    next++;
  }
  return (text, steps) => {
    let sum = 0, row = 0;
    for (let i = 0; i < text.length; i++) {
      const col = place[text.charCodeAt(i)] ?? 0, delta = pairs[row + col]!;
      if (delta) sum += roundKern(delta * steps * KERN_STEPS / 2048);
      row = col * stride;
    }
    return sum / KERN_STEPS;
  };
}

export function slideKerning(name: string, style: number): SlideAdjustment {
  const styles = entryOf(SLIDE_KERNING, name)?.split('/');
  return styles ? readSlideKerning(styles[style] || styles[style & 1] || styles[style & 2] || styles[0]!) : none;
}

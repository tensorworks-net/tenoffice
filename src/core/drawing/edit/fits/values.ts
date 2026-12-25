// The plain values in drawings, no larger than whoever lays them out and writes them can bear.
import { parseXml } from '../../../package/xml.ts';
import { numberIn, textLike, wholeIn } from '../../../document/schema.ts';

export const number = numberIn(-1e10, 1e10);        // lengths, angles, shares; and numbers of 32 bits that files have
export const count = wholeIn(0, 1e6);               // how many, or the how-manieth
export const level = wholeIn(0, 100);

// XML that is written as it stands: what is no XML would be the end of the whole part of the file.
const known = new Map<string, boolean>();
export const markup = textLike((value) => {
  let fits = known.get(value);
  if (fits === undefined) {
    try { parseXml(`<extra>${value}</extra>`); fits = true; } catch { fits = false; }
    if (known.size > 500) known.clear();
    known.set(value, fits);
  }
  return fits;
});

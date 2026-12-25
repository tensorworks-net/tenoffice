// The strings of the table that cells share, which can have parts in other fonts and how they are pronounced.
import type { Reader } from '../../core/ole/biff/bytes.ts';
import { readCharacters, readRuns } from '../../core/ole/biff/text.ts';
import { readPhonetics, type Phonetics } from '../biff/phonetics.ts';

const PHONETIC = 4, RICH = 8;

export interface RichString {
  readonly text: string;
  readonly runs?: readonly (readonly [at: number, font: number])[];
  readonly phonetics?: Phonetics;
}

// A string of the table: XLUnicodeRichExtendedString.
export function readRichString(reader: Reader): RichString {
  const count = reader.u16(), flags = reader.u8();
  const runCount = flags & RICH ? reader.u16() : 0, phonetic = flags & PHONETIC ? reader.i32() : 0;
  const text = readCharacters(reader, count, flags);
  const runs = runCount ? readRuns(reader, runCount) : undefined;
  if (phonetic <= 0) return runs ? { text, runs } : { text };
  const next = Math.min(reader.at + phonetic, reader.end), phonetics = phonetic > 14 ? readPhonetics(reader) : undefined;
  reader.skip(next - reader.at);
  return { text, ...(runs && { runs }), ...(phonetics?.text && { phonetics }) };
}

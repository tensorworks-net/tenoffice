// The names of bookmarks as Word takes them, for files that it is to open: other programs have longer ones. Word cuts them off itself,
// which leaves what refers to them without a place, and drops the second of two that begin alike.
import { crc32 } from '../core/package/checksum.ts';
import { applyDelta } from '../core/text/delta.ts';
import { isParagraph, type RichText } from '../core/text/text.ts';
import { bookmarkIn } from './fields/instruction.ts';

const LONGEST = 40;
// Word compares names without regard to case. Do not cut a surrogate pair at the end of the part we keep.
export function shortName(name: string): string {
  if (name.length <= LONGEST) return name;
  const prefix = name.slice(0, LONGEST - 9).replace(/[\ud800-\udbff]$/, '').replace(/[^\p{L}\p{M}\p{N}_]/gu, '_').replace(/^[^\p{L}_]/u, '_');
  const number = crc32(new TextEncoder().encode(name.toLowerCase())).toString(16).padStart(8, '0');
  return prefix + '_' + number;
}

// The code of a field, including names in fields nested in it. A computed name has no literal to replace.
export function withShortName(instruction: string): string {
  if (instruction.length <= LONGEST) return instruction;
  return instruction.replace(/(^|\x13)([^\x13-\x15]+)/g, (whole, before: string, code: string) => {
    const found = code.length > LONGEST && bookmarkIn(code);
    return found && found.name.length > LONGEST ? before + code.slice(0, found.from) + shortName(found.name) + code.slice(found.to) : whole;
  });
}

// Fields such as GOTOBUTTON keep a formatted label after the name. The name itself can span several runs.
export function withShortCode(code: RichText): RichText {
  const first = code.blocks[0];
  if (!isParagraph(first)) return code;
  const text = first.content.map(({ text }) => text ?? '\x13').join(''), found = text.length > LONGEST && bookmarkIn(text);
  if (!found || found.name.length <= LONGEST) return code;
  return applyDelta(code, [{ retain: found.from }, { delete: found.to - found.from }, { insert: shortName(found.name) }]);
}

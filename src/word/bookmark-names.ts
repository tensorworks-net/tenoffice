// The names of bookmarks as Word takes them, for files that it is to open: other programs have longer ones. Word cuts them off itself,
// which leaves what refers to them without a place, and drops the second of two that begin alike.
import { crc32 } from '../core/package/checksum.ts';

const LONGEST = 40;
// A link with an address is to a place in another file.
const NAMED = /((?:^|\x13)\s*(?:(?:REF|PAGEREF|NOTEREF|GOTOBUTTON)\s+|HYPERLINK\s+(?:""\s+)?(?:\\\w\s+(?:"[^"]*"\s+)?)*?\\l\s+)"?)([^\s"\x13-\x15]+)/gi;

// Told apart by a number.
export const shortName = (name: string): string => (name.length <= LONGEST ? name : `${name.slice(0, LONGEST - 9)}_${crc32(new TextEncoder().encode(name)).toString(16).padStart(8, '0')}`);
// The code of a field that refers to a bookmark, by the name that this has in the file.
export const withShortName = (instruction: string): string => instruction.replace(NAMED, (_, before: string, name: string) => before + shortName(name));

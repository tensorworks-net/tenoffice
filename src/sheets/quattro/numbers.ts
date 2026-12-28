// How Quattro Pro for Windows shows numbers: by a code, or by a format that somebody wrote in its own language.

const FIXED = 1, SCIENTIFIC = 2, CURRENCY = 3, PERCENT = 4, COMMA = 5, OWN = 7;
const SPECIAL: Readonly<Record<number, string>> = {
  4: ';;;', 5: 'd-mmm-yy', 6: 'd-mmm', 7: 'mmm-yy', 8: 'm/d/yy', 9: 'm/d', 10: 'h:mm:ss AM/PM', 11: 'h:mm AM/PM', 12: 'hh:mm:ss', 13: 'hh:mm',
};
const LATER: Readonly<Record<number, string>> = { ...SPECIAL, 8: 'dddd, mmmm d, yyyy', 9: 'mm/dd/yyyy', 14: 'd-mmm-yyyy', 15: 'mmm-yyyy' };
const NONE = 0xff;

const places = (count: number): string => (count ? `.${'0'.repeat(count)}` : '');
const inBrackets = (positive: string): string => `${positive}_);(${positive})`;

// Of .wb1, .wb2 and .wb3: a byte, whose upper half says the kind.
export function numberOfByte(format: number, own: ReadonlyMap<number, string>): string | undefined {
  const low = format & 15, decimals = places(low);
  if (format === NONE) return undefined;
  switch ((format >> 4) & 7) {
    case FIXED: return `0${decimals}`;
    case SCIENTIFIC: return `0${decimals}E+00`;
    case CURRENCY: return inBrackets(`$#,##0${decimals}`);
    case PERCENT: return `0${decimals}%`;
    case COMMA: return inBrackets(`#,##0${decimals}`);
    case OWN: return own.get(low);
    default: return SPECIAL[low];
  }
}

// Of .qpw: two bytes, of which the lowest five bits are about the kind that the others say.
export function numberOfWord(format: number, own: ReadonlyMap<number, string>): string | undefined {
  const decimals = places(format & 15);
  switch (format >> 5) {
    case 0: return LATER[format & 31];
    case 1: return `0${decimals}`;
    case 2: return `0${decimals}_);(0${decimals})`;
    case 3: return `#,##0${decimals}`;
    case 4: return inBrackets(`#,##0${decimals}`);
    case 5: case 7: return `$#,##0${decimals}`;
    case 6: case 8: return inBrackets(`$#,##0${decimals}`);
    case 9: return format & 16 ? `0${decimals}E+00` : `0${decimals}%`;
    case 10: return '# ??/??';
    default: return own.get((format >> 4) - 22);
  }
}

// ---- formats of one's own ----

const DATES: ReadonlyMap<string, string> = new Map(Object.entries({
  d: 'd', dd: 'dd', wday: 'ddd', weekday: 'dddd', m: 'm', mm: 'mm', mo: 'm', mmo: 'mm', mon: 'mmm', month: 'mmmm', yy: 'yy', yyyy: 'yyyy',
  h: 'h', hh: 'hh', mi: 'm', mmi: 'mm', s: 's', ss: 'ss', ampm: 'AM/PM',
}));
const WORDS = /'([^']*)'|\\(.)|\*(.)|(weekday|wday|month|mon|mmo|mmi|mo|mi|mm|m|dd|d|yyyy|yy|hh|h|ss|s|ampm)|(.)/gis;

// `TMonth' 'D', 'YYYY` is a date and `N9,999.00` a number: there 9 is a digit that may be missing, and text is in apostrophes. There can
// be one for numbers above zero, one for zero and one for those below, which Excel has in another order.
export function translated(format: string): string | undefined {
  if (!/^[tn]/i.test(format)) return undefined;
  const parts: string[] = [];
  let part = '', isDate = false, isStart = true;
  for (const [all, said, escaped, , word, other] of format.matchAll(WORDS)) {
    const text = said ?? escaped;
    if (isStart && /^[tn]/i.test(all)) isDate = /^t/i.test(all);
    else if (all === ';') {
      parts.push(part);
      part = '';
    } else if (text !== undefined) part += quoted(text);
    else if (word !== undefined) part += isDate ? DATES.get(word.toLowerCase()) ?? '' : quoted(word);
    else if (other !== undefined) part += other === '9' && !isDate ? '#' : isDate ? sign(other) : sign(other.toUpperCase());
    isStart = all === ';';
  }
  parts.push(part);
  if (parts.length === 3) parts.push(parts.splice(1, 1)[0]!);
  return parts.some(Boolean) ? parts.join(';') : undefined;
}

const quoted = (text: string): string => (text ? `"${text.replaceAll('"', '')}"` : '');
// What means the same to Excel, or itself.
const sign = (character: string): string => (/[0#%.,:/\s$()+E-]/.test(character) ? character : quoted(character));

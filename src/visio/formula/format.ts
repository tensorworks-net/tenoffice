// Values as texts, by format pictures like Excel's: `0.00 u` with the unit behind it, `# #/# u` in fractions, `MMM d, yyyy`,
// and `@` for texts. In front may stand what the number is in, and what it is to be shown in: `<FT,IN>0.0 u`.
import { entryOf } from '../../core/entries.ts';
import { dateOf } from './dates.ts';
import { unitOf, type Unit } from './units.ts';
import { errorOf, numberOf, textOf, type Value } from './value.ts';

const PICTURES: Readonly<Record<number, string>> = {
  0: '0.####', 1: '0.#### u', 2: '0', 3: '0u', 4: '0.0', 5: '0.0 u', 6: '0.00', 7: '0.00 u', 8: '0.000', 9: '0.000 u', 10: '<,FEET/INCH>0.000 u', 11: '<,rad>0.#### u', 12: '<,deg>0.# u',
  13: '<,FEET/INCH># #/# u', 14: '<,FEET/INCH># #/## u', 15: '0 #/#', 16: '0 #/# u', 17: '0 #/##', 18: '0 #/## u',
  20: 'ddddd', 21: 'dddddd', 22: 'M/d/yy', 23: 'MM/dd/yy', 24: 'MMM d, yyyy', 25: 'MMMM d, yyyy', 26: 'd/M/yy', 27: 'dd/MM/yy', 28: 'd MMM, yyyy', 29: 'd MMMM, yyyy',
  30: 'T', 31: 'h:mm', 32: 'hh:mm', 33: 'H:mm', 34: 'HH:mm', 35: 'h:mm tt', 36: 'hh:mm tt', 37: '@', 38: '@-', 39: '@+',
  200: 'M/d/yyyy',
};
export const fieldPicture = (index: number): string => (index >= 0 && index <= 18 ? `esc(${index})` : `{<${index}>}`);

const LONGEST = 255;                       // letters of a picture; those that people write have twenty

// `unit` is what the value is in by itself, as its cell says.
export function formatValue(value: Value, picture: string, { from = '', to = '', unit }: { readonly from?: string; readonly to?: string; readonly unit?: Unit | undefined } = {}): string {
  if (!picture) return '';
  if (picture.length > LONGEST) throw errorOf('#VALUE!');
  let format = picture.replace(/^\{<(\d+)>\}$|^esc\((\d+)\)$/i, (_, first?: string, second?: string) => PICTURES[Number(first ?? second)] ?? PICTURES[first === undefined || typeof value === 'string' ? 0 : 200]!);
  let source = unitOf(from), shown = unitOf(to);
  const cast = /^<([^,<>]*),([^<>]*)>/.exec(format);
  if (cast) {
    format = format.slice(cast[0].length);
    source ??= unitOf(cast[1]!);
    shown ??= unitOf(cast[2]!);
  }
  format = format.replace(/^\{\{(.*)\}\}$/s, '$1').replace(/^c$/i, 'ddddd'); // that is how pictures of dates are marked, and what is short for the usual one
  if (typeof value === 'string' && (format.includes('@') || Number.isNaN(Number(value)) || !value.trim())) return formatText(value, format);
  if (format.includes('@')) return formatText(textOf(value), format);
  const number = numberOf(value) * (unit ? 1 : source?.size ?? 1), last = shown ?? unit ?? source;
  return /^(?:[^"\\]|"[^"]*"|\\.)*?(?:[dMyHhTt]|s+)/.test(format) && !/[0#]/.test(format) ? formatDate(number, format) : formatNumber(number / (last?.size ?? 1), format, last?.shown ?? '');
}

// Of a picture in parts, for what is above, below and at zero, the fourth is for texts.
const formatText = (text: string, format: string): string => (format.includes('@')
  ? (format.split(';')[3] ?? format).replace(/@([+-]?)/g, (_, change: string) => (change === '+' ? text.toUpperCase() : change === '-' ? text.toLowerCase() : text)) : text);

// ---- numbers ----

const TOKEN = /"([^"]*)"|'([^']*)'|\\(.)|([0#](?:[0#,]*)(?:\.[0#]*)?(?:[eE][-+]?0+)?(?:\s*[0#]+\/(?:\d+|[#0]+))?|#+\/#+)|(\s*)(uu?)\b|(.)/gsu;

function formatNumber(value: number, format: string, unit: string): string {
  const parts = format.split(';'), section = value < 0 && parts[1] ? parts[1] : value === 0 && parts[2] ? parts[2] : parts[0]!;
  const sign = value < 0 && !(parts[1] && section === parts[1]) ? '-' : '';
  let done = false;
  const made = section.replace(TOKEN, (_, quoted?: string, single?: string, escaped?: string, digits?: string, space?: string, marks?: string, other?: string) => {
    if (quoted !== undefined || single !== undefined) return quoted ?? single!;
    if (escaped !== undefined) return escaped;
    if (digits !== undefined) { if (done) return ''; done = true; return digitsOf(Math.abs(value * (section.includes('%') ? 100 : 1)), digits); }
    if (marks !== undefined) return unit ? `${space}${unit.trim()}` : '';
    return other ?? '';
  });
  return `${/[1-9]/.test(made) ? sign : ''}${made}`;
}

function digitsOf(value: number, picture: string): string {
  const [, whole = '', by] = /^(.*?)\s*[0#]+\/(\d+|[#0]+)$/s.exec(picture) ?? [];
  if (by !== undefined) return fraction(value, by, whole !== '');
  const [front = '', behind = ''] = picture.replace(/[eE].*$/, '').split('.'), least = behind.replace(/#+$/, '').length;
  let [integer = '0', decimals = ''] = (value < 1e21 ? value.toFixed(Math.min(100, behind.length)) : String(value)).split('.');
  while (decimals.length > least && decimals.endsWith('0')) decimals = decimals.slice(0, -1);
  integer = integer.padStart(front.replace(/[^0]/g, '').length, '0');
  if (front.includes(',')) integer = integer.replace(/\B(?=(\d{3})+$)/g, ',');
  if (integer === '0' && !front.includes('0')) integer = '';
  return decimals ? `${integer}.${decimals}` : integer;
}

function fraction(value: number, by: string, hasWhole: boolean): string {
  const fixed = /^\d+$/.test(by) && Number(by) ? Number(by) : undefined, most = fixed ?? 10 ** Math.min(by.length, 3) - 1;
  let whole = hasWhole ? Math.floor(value) : 0, best = [0, 1] as [number, number], least = Infinity;
  for (let below = fixed ?? 1; below <= most; below++) {
    const above = Math.round((value - whole) * below), off = Math.abs((value - whole) - above / below);
    if (off < least - 1e-12) { least = off; best = [above, below]; }
  }
  if (hasWhole && best[0] === best[1]) { whole++; best = [0, 1]; }
  return best[0] ? `${whole ? `${whole} ` : ''}${best[0]}/${best[1]}` : String(whole);
}

// ---- dates ----

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const two = (value: number): string => String(value).padStart(2, '0');

function formatDate(days: number, format: string): string {
  const date = dateOf(days);
  if (Number.isNaN(date.getTime())) return '';
  const day = date.getUTCDate(), month = date.getUTCMonth(), year = date.getUTCFullYear(), hour = date.getUTCHours(), half = hour % 12 || 12, isMorning = hour < 12;
  const shown: Readonly<Record<string, string>> = {
    d: String(day), dd: two(day), ddd: DAYS[date.getUTCDay()]!.slice(0, 3), dddd: DAYS[date.getUTCDay()]!, ddddd: `${month + 1}/${day}/${year}`, dddddd: `${DAYS[date.getUTCDay()]}, ${MONTHS[month]} ${two(day)}, ${year}`,
    M: String(month + 1), MM: two(month + 1), MMM: MONTHS[month]!.slice(0, 3), MMMM: MONTHS[month]!, y: String(year % 100), yy: two(year % 100), yyyy: String(year),
    h: String(half), hh: two(half), H: String(hour), HH: two(hour), m: String(date.getUTCMinutes()), mm: two(date.getUTCMinutes()), s: String(date.getUTCSeconds()), ss: two(date.getUTCSeconds()),
    t: isMorning ? 'A' : 'P', tt: isMorning ? 'AM' : 'PM', T: `${half}:${two(date.getUTCMinutes())}:${two(date.getUTCSeconds())} ${isMorning ? 'AM' : 'PM'}`,
  };
  return format.replace(/"([^"]*)"|'([^']*)'|\\(.)|(d{1,6}|M{1,4}|y{1,4}|h{1,2}|H{1,2}|m{1,2}|s{1,2}|t{1,2}|T)/gs, (_, quoted?: string, single?: string, escaped?: string, part?: string) =>
    quoted ?? single ?? escaped ?? entryOf(shown, part!) ?? String(year));
}

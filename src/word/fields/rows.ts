// What mail merges fill in from the columns of a row: a field of it, or the address and the greeting of a letter
// (§17.16.5.1 and §17.16.5.24, as [MS-OI29500] 2.1.460 and 2.1.476 correct them). What Word does with formats, and with what
// is missing, was seen in letters that it merged.
import { entryOf } from '../../core/entries.ts';
import { child, elements, parseXml } from '../../core/package/xml.ts';
import type { WordDocument } from '../model.ts';
import type { Here, Row } from './context.ts';
import type { Instruction } from './instruction.ts';

type Value = string | number | Date;

// The row that is on: undefined outside of a merge, and an empty one after the last. A header is that of a letter's first.
export function rowOf({ facts: { merge }, memory, place }: Here): Row | undefined {
  return merge && (merge.rows[(merge.at ?? 0) + (place.at.part === 'header' ? 0 : memory.passed)] ?? {});
}

// Word writes 'First_Name' for a column that is called 'First Name'.
const keyOf = (name: string): string => name.trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '_');

export function valueOf(row: Row, name: string): Value | undefined {
  const key = Object.hasOwn(row, name) ? name : Object.keys(row).find((own) => keyOf(own) === keyOf(name)), value = key === undefined ? undefined : entryOf(row, key);
  return value === undefined || value === null || value === '' ? undefined
    : typeof value === 'number' || value instanceof Date ? value : String(value).replace(/\r\n?|\n/g, '\v'); // lines, not paragraphs
}

// Whether there is a column that the document may mean by this name.
export const hasColumn = (columns: readonly string[], name: string): boolean => columns.some((own) => own === name || keyOf(own) === keyOf(name));

// What somebody would call a row by: the name of who it is for, or else the first thing that it says.
export const rowName = (row: Row, document: WordDocument): string =>
  ['FIRST0', 'LAST0'].map((part) => partOf(part, row, document)).filter(Boolean).join(' ') || Object.keys(row).map((column) => valueOf(row, column)).find((value): value is string => typeof value === 'string')?.replaceAll('\v', ' ') || '';

// ---- parts of an address ----

// By their names in a format, as <<_TITLE0_>> or /t0: what Word calls them, and what the columns are called that it takes for
// them if the document does not say.
const PARTS: Readonly<Record<string, readonly [code: string, name: string, ...others: string[]]>> = {
  TITLE0: ['t0', 'Courtesy Title', 'Title', 'Salutation'], NICK0: ['n0', 'Nickname'], FIRST0: ['f0', 'First Name', 'First', 'FirstName', 'Given Name'], MIDDLE0: ['m0', 'Middle Name', 'Middle', 'MiddleName'],
  LAST0: ['l0', 'Last Name', 'Last', 'LastName', 'Surname', 'Family Name', 'Name'], SUFFIX0: ['s0', 'Suffix'],
  TITLE1: ['t1', 'Spouse/Partner Courtesy Title'], NICK1: ['n1', 'Spouse/Partner Nickname'], FIRST1: ['f1', 'Spouse/Partner First Name', 'Spouse'], MIDDLE1: ['m1', 'Spouse/Partner Middle Name'],
  LAST1: ['l1', 'Spouse/Partner Last Name'], SUFFIX1: ['s1', 'Spouse/Partner Suffix'],
  COMPANY: ['c', 'Company', 'Company Name', 'Organization'], STREET1: ['r', 'Address 1', 'Address', 'Street', 'Street Address'], STREET2: ['e', 'Address 2'], CITY: ['i', 'City', 'Town'],
  STATE: ['a', 'State', 'Province', 'State or Province', 'County'], POSTAL: ['z', 'Postal Code', 'PostalCode', 'Postcode', 'ZIP Code', 'ZIP'], COUNTRY: ['d', 'Country or Region', 'Country', 'Country/Region'],
};
const BY_CODE: Readonly<Record<string, string>> = Object.fromEntries(Object.entries(PARTS).map(([part, [code]]) => [code, part]));

function partOf(part: string, row: Row, { settings }: WordDocument): string {
  const [, name, ...others] = entryOf(PARTS, part) ?? ['', ''], column = columnsOf(settings.extra)?.get(name);
  const value = column !== undefined ? valueOf(row, column) : [name, ...others].map((own) => valueOf(row, own)).find((found) => found !== undefined);
  return value === undefined || value instanceof Date ? '' : String(value);
}

// The columns by what they are to Word, from the data source that the document is connected with (§17.14.15).
const known = new Map<string, ReadonlyMap<string, string>>();
function columnsOf(extra: string | undefined): ReadonlyMap<string, string> | undefined {
  const text = extra && /<w:odso>(?:(?!<w:odso>).)*<\/w:odso>/s.exec(extra)?.[0];
  if (!text) return undefined;
  let columns = known.get(text);
  if (!columns) {
    const at = (element: Parameters<typeof child>[0], name: string): string | undefined => child(element, name)?.attributes['w:val'];
    columns = new Map([...elements(parseXml(text))].flatMap((element) => { const name = at(element, 'w:name'), mapped = at(element, 'w:mappedName'); return element.name === 'w:fieldMapData' && name && mapped ? [[mapped, name]] : []; }));
    if (known.size > 20) known.clear();
    known.set(text, columns);
  }
  return columns;
}

// ---- formats ----

// Groups like '<<, _STATE_>>', which are there if the part in them is.
const GROUP = /<<([^<>]*)>>/g, PART = /_([A-Z]+[012]?)_|\/([a-z][01]?)/;
const partIn = (group: string): string | undefined => { const [, name, code] = PART.exec(group) ?? []; return name ?? (code && entryOf(BY_CODE, code)); };
const fillGroup = (group: string, text: string): string => (text ? group.replace(PART, () => text) : '');

const USUAL = '<<_COMPANY_\n>><<_FIRST0_>><< _LAST0_>>\n<<_STREET1_\n>><<_STREET2_\n>><<_CITY_>><< _STATE_>><< _POSTAL_>><<\n_COUNTRY_>>';

// \c 2 with \e "Australia": the country only if it is another. That \c 0 leaves it out is said, but not done.
export function addressOf({ switches }: Instruction, row: Row, document: WordDocument): string {
  const home = switches.get('c') === '2' ? switches.get('e')?.trim().toLowerCase() : undefined;
  const text = formatOf(switches.get('f') ?? USUAL).replace(GROUP, (_, group: string) => {
    const part = partIn(group), value = part ? partOf(part, row, document) : '';
    return part === 'COUNTRY' && value.trim().toLowerCase() === home ? '' : fillGroup(group, value);
  });
  return text.replace(/(?:(?<!\s)\s+)?\n\s*/g, '\n').trim();
}

// The formats that there are for the names in a greeting. For any other there is the text for want of a name, \e.
const GREETINGS: ReadonlySet<string> = new Set([
  'TITLE0 LAST0', 'TITLE0 TITLE1 LAST0', 'TITLE0 FIRST0 LAST0 SUFFIX0', 'TITLE0 NICK0 LAST0 SUFFIX0', 'FIRST0 LAST0 SUFFIX0', 'NICK0 LAST0 SUFFIX0', 'FIRST0 FIRST1 LAST0', 'NICK0 FIRST1 LAST0',
  'FIRST0', 'NICK0', 'FIRST0 FIRST1', 'NICK0 FIRST1', 'LAST0',
]);

// How Word would greet the people in a list, as far as it says what they are called: 'Dear Mr. Lee,', 'Dear Ann,'. Who has no name there
// is a Sir or a Madam.
export function greetingFor(columns: readonly string[]): string {
  const has = (part: string): boolean => (entryOf(PARTS, part) ?? []).slice(1).some((name) => hasColumn(columns, name));
  const names = has('TITLE0') && has('LAST0') ? '<<_TITLE0_>><< _LAST0_>>' : has('FIRST0') ? '<<_FIRST0_>>' : '<<_LAST0_>>';
  return `GREETINGLINE \\f "<<_BEFORE_ Dear >>${names}<<_AFTER_ ,>>" \\e "Dear Sir or Madam,"`;
}

export function greetingOf({ switches }: Instruction, row: Row, document: WordDocument): string {
  const groups = [...formatOf(switches.get('f') ?? '').matchAll(GROUP)].map(([, group = '']) => group.replaceAll('\n', ''));
  const around = (pattern: RegExp): string => groups.map((group) => pattern.exec(group)?.[1]).find((text) => text !== undefined) ?? '';
  const names = groups.flatMap((group) => { const part = partIn(group); return part && Object.hasOwn(PARTS, part) ? [{ group, part, text: partOf(part, row, document) }] : []; });
  if (!groups.length) return '';
  const [first, last] = [partOf('FIRST0', row, document), partOf('LAST0', row, document)];
  // Without a title, or whatever else is wanted, somebody is called by the names that there are.
  const said = !GREETINGS.has(names.map(({ part }) => part).join(' ')) ? '' : names.every(({ text, part }) => text || part === 'SUFFIX0') ? names.map(({ group, text }) => fillGroup(group, text)).join('') : first && [first, last].filter(Boolean).join(' ');
  return said ? `${around(/^(?:_BEFORE_|\/g) ?(.*)$/)}${said.trim()}${around(/^(?:_AFTER_|\/x) ?(.*)$/)}` : switches.get('e') ?? '';
}

// Lines end with a carriage return in what Word writes. A backslash is nothing by itself.
const formatOf = (text: string): string => text.replace(/\r\n?|\v/g, '\n').replace(/\\(.)/g, '$1');

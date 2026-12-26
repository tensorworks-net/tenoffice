// Whether a Word file is as [MS-DOC] demands, for want of Word: what Word would refuse, LibreOffice and our own reader
// often forgive. It shares no code with the library's reader but what takes the streams out of the file and decrypts them.
// What Word's own files do not keep to is not asked for here; test/doc-strict.corpus.ts finds out.
import { findStorage } from '../../src/core/package/cfb.ts';
import { open } from '../../src/word/doc/open.ts';
import { ART, artRecords, checkDrawing, checkEntries, checkGroup, FLAG } from './art.ts';
import { checkCfb } from './cfb.ts';
import { checkFib, type DocStreams, type Fib, type Tell } from './fib.ts';
import { checkAnchors, checkParts, type Shapes } from './parts.ts';
import { checkStylesAndLists } from './styles.ts';
import { checkText, isOn, valueOf, type TextOf } from './text.ts';
import { CODE, i16, i32, u16, u32, type Modification } from './values.ts';

export interface Problem { readonly rule: string; readonly detail?: string }

export function strictFile(data: Uint8Array, password?: string): Problem[] {
  const { file, streams } = open(data, password === undefined ? {} : { password }), pool = file && findStorage(file, 'ObjectPool'), found = new Map<string, Problem>();
  // Each rule once, with the first example.
  const tell: Tell = (rule, detail) => { if (!found.has(rule)) found.set(rule, { rule, ...(detail !== undefined && { detail: String(detail) }) }); };
  checkCfb(data, tell);
  checkDoc({ ...streams, ...(pool && { objects: new Set(pool.entries.keys()) }) }, tell);
  return [...found.values()];
}

function checkDoc(streams: DocStreams, tell: Tell): void {
  const fib = checkFib(streams, tell);
  if (!fib) return;
  const text = checkText(streams, fib, tell), counts = checkParts(streams, fib, text, tell), looks = new Set<readonly Modification[]>();
  for (let at = 0; at < text.length; at++) looks.add(text.look(at));
  checkStylesAndLists(streams.table, fib, text, looks, counts, tell);
  checkSettings(fib, [...looks, ...text.paragraphs.map(({ look }) => look)], tell);
  checkAnchors(fib, text, checkDrawings(streams, fib, tell), tell);
  checkData(streams, text, tell);
}

// What the settings say that the document may have, by the bit that has to be set for each modification ([MS-DOC] 2.7.5).
const MAY_HAVE = [
  [504 * 8 + 3, 'fMaybeFitText', ['CFitText']], [504 * 8 + 29, 'fMaybeFEL', ['CFELayout']], [504 * 8 + 30, 'fCharLineUnits', ['PDxcLeft', 'PDxcLeft1', 'PDxcRight', 'PDylBefore', 'PDylAfter']],
] as const;
function checkSettings(fib: Fib, looks: readonly (readonly Modification[])[], tell: Tell): void {
  const settings = fib.part('settings'), codes = new Set(looks.flatMap((look) => look.flatMap(({ code, value }) => (value.some(Boolean) ? [code] : []))));
  if (settings.length < 544) return;
  for (const [bit, name, users] of MAY_HAVE) {
    const used = users.find((user) => codes.has(CODE[user]!));
    if (used && !(settings[bit >> 3]! & (1 << (bit & 7)))) tell('The settings say that the document does not have what it has', `${name}: ${used}`);
  }
}

const NO_SHAPES: Shapes = { shapes: new Set(), boxes: new Map() }, TEXT_ID = 0x80;
function checkDrawings({ main }: DocStreams, fib: Fib, tell: Tell): [Shapes, Shapes] {
  const data = fib.part('drawings'), result: [Shapes, Shapes] = [NO_SHAPES, NO_SHAPES];
  if (!data.length) return result;
  if (u16(data, 2) !== ART.group) { tell('The drawings do not begin with their group'); return result; }
  const end = 8 + u32(data, 4), [first] = artRecords(data.subarray(0, end), tell), group = first && checkGroup(first, main, tell), known = new Set<number>();
  if (!group) return result;
  let drawings = 0;
  for (let at = end; at < data.length;) {
    const place = data[at]!, length = u32(data, at + 5);
    if (place > 1 || u16(data, at + 3) !== ART.drawing) { tell('A drawing is for neither the main text nor the headers', place); break; }
    const [drawing] = artRecords(data.subarray(at + 1, at + 9 + length), tell), all = drawing ? checkDrawing(drawing, group, known, tell) : [];
    at += 9 + length;
    drawings++;
    const boxes = new Map<number, number>();
    for (const { id, options, record } of all) {
      const box = options.get(TEXT_ID), marker = record.children.find(({ type }) => type === ART.text);
      if (box && box % 0x10000 === 0) boxes.set(id, box / 0x10000);
      if (marker && u32(marker.data) !== box) tell('A shape names another text at its end than among its properties', `${u32(marker.data)} for ${box}`);
    }
    result[place as 0 | 1] = { shapes: new Set(all.flatMap(({ id, isTop, flags }) => (isTop && !(flags & (FLAG.patriarch | FLAG.background | FLAG.deleted)) ? [id] : []))), boxes };
  }
  if (group.drawings !== drawings) tell('There are not as many drawings as the group says', `${drawings} for ${group.drawings}`);
  return result;
}

// ---- pictures, form fields and objects ----

const ENCRYPTED = 0x100, HEAD = 0x44, SHAPE = 0x64, SHAPE_FILE = 0x66, FORMS = /^\s*FORM(TEXT|CHECKBOX|DROPDOWN)\b/i;
function checkData({ main, data, objects }: DocStreams, text: TextOf, tell: Tell): void {
  const seen = new Set<string>();
  for (let at = 0; at < text.length; at++) {
    const character = text.char(at);
    if (character !== 1 && character !== 0x14) continue;
    const look = text.look(at), location = valueOf(look, 'CPicLocation');
    if (!isOn(look, 'CFSpec')) continue;
    if (character === 0x14) {
      if (isOn(look, 'CFOle2') !== isOn(look, 'CFObj')) tell('Something is an object by one of its marks and not by the other');
      // Those of a file with a password are in the data stream.
      if (isOn(look, 'CFOle2') && !(u16(main, 10) & ENCRYPTED) && (!location || !objects?.has(`_${u32(location)}`))) tell('An object is not in the pool', location && u32(location));
      continue;
    }
    if (!location) { tell('A picture does not say where it is'); continue; }
    const from = i32(location), isBinary = isOn(look, 'CFData'), key = `${from} ${isBinary}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const length = i32(data, from), head = u16(data, from + 4), kind = i16(data, from + 6);
    if (from < 0 || length < HEAD || from + length > data.length) { tell('A picture lies outside the data stream', `${from} + ${length} of ${data.length}`); continue; }
    if (head !== HEAD) tell('The head of a picture has another length than 68', head);
    if (isBinary) checkForm(data.subarray(from + HEAD, from + length), text, at, tell);
    else if (kind === SHAPE || kind === SHAPE_FILE) {
      if (u16(data, from + 66)) tell('cProps of a picture is not 0');
      const name = kind === SHAPE_FILE ? 1 + data[from + HEAD]! : 0, records = artRecords(data.subarray(from + HEAD + name, from + length), tell, 'a picture');
      if (records[0]?.type !== ART.shape) tell('A picture does not begin with its shape');
      checkEntries(records.slice(1), tell);
      const used = records[0]?.children.find(({ type }) => type === ART.options);
      if (used && records.length < 2 && Array.from({ length: used.instance }, (_, i) => i * 6).some((k) => (u16(used.data, k) & 0x7fff) === 0x4104 && u32(used.data, k + 2) > 0)) tell('A picture is not beside its shape');
    } else if (![8, 0x5e, 0x62, 0x63].includes(kind)) tell('A picture is stored in a way that there is not', kind);
  }
}

const MOST_LETTERS = { name: 20, start: 255, format: 64, help: 255, status: 138, entry: 32, exit: 32 };
function checkForm(data: Uint8Array, text: TextOf, place: number, tell: Tell): void {
  let from = place;
  while (from > 0 && text.char(from) !== 0x13) from--;
  // Other fields keep something else there.
  if (!FORMS.test(String.fromCharCode(...Array.from({ length: 14 }, (_, i) => Math.max(0, text.char(from + 1 + i)))))) return;
  // Word keeps what a file has from Word 95 as it was, which is without a version.
  if (u32(data) !== 0xffffffff) return;
  if (valueOf(text.look(place), 'CFFldVanish')?.[0] !== 0x81) tell('A form field is not hidden with the code of its field, and Word finds nothing about it');
  const kind = u16(data, 4) & 3;
  let at = 10;
  const string = (what: keyof typeof MOST_LETTERS): number => {
    const length = u16(data, at), end = at + 2 + length * 2;
    if (end + 2 > data.length || u16(data, end)) tell('A string of a form field is cut off or does not end with 0', what);
    if (length > MOST_LETTERS[what]) tell('A string of a form field is too long', `${what}: ${length}`);
    at = end + 2;
    return length;
  };
  if (kind === 3) { tell('A form field is of a kind that there is not'); return; }
  if (kind !== 0 && u16(data, 6)) tell('Only a field for text may say how long it may be');
  if (kind === 1 && (u16(data, 8) < 2 || u16(data, 8) > 3168)) tell('A box to tick has a size that there is not', u16(data, 8));
  string('name');
  let chosen = 0;
  if (kind === 0) string('start');
  else { chosen = u16(data, at); at += 2; }
  if (string('format') && kind) tell('Only a field for text may have a format');
  for (const what of ['help', 'status', 'entry', 'exit'] as const) string(what);
  if (kind === 1 && chosen > 1) tell('A box to tick begins neither ticked nor empty', chosen);
  if (kind === 2) {
    const count = u16(data, at + 2);
    if (u16(data, at) !== 0xffff || count > 25) tell('A field to choose from has more than 25 choices, or none that can be read', count);
    if (chosen >= Math.max(1, count)) tell('A field to choose from begins with a choice that is not there', `${chosen} of ${count}`);
    at += 6;
    for (let i = 0; i < count; i++) at += 2 + u16(data, at) * 2;
  }
  if (at !== data.length) tell('A form field has another length than what is in it', `${at} of ${data.length}`);
}

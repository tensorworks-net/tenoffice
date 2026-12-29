// Ways to damage a file: each gives it with something else wrong, and says what. The damage is done inside, to a part, a
// stream, a record or a tag, and the containers around it are made anew, for damage to a container is found at once.
import { readCfb, writeCfb, isCfb, type CfbStorage, type CfbStream } from '../../src/core/package/cfb.ts';
import { isZip, readZip, writeZip } from '../../src/core/package/zip.ts';
import { dice, pick, type Dice } from '../../test/dice.ts';
import { damageDrawing } from './drawings.ts';
import { damageRecords, RECORDS } from './records.ts';

export { dice, type Dice };

interface Work {
  readonly roll: Dice;
  readonly parts?: RegExp;                 // only parts and streams with such a name
  readonly say: (what: string) => void;
}

const NUMBERS = ['0', '-1', '1', '2', '255', '32767', '-32768', '65535', '1048576', '2147483647', '-2147483648', '4294967296', '99999999999999999999', '1e308', '0.0000001', 'NaN', ''];
export const NAMES = ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'valueOf'];
const WORDS = [...NUMBERS, ...NAMES, 'A1', 'XFD1048576', 'A1:XFD1048576', 'A0', '#REF!', 'true', '&amp;', '&lt;script&gt;', '𝒳', '\u0000', 'rId1', '../../../x', '_x0000_', '100%', 'auto', 'none', 'javascript:alert(1)'];
const REPEATS = [2, 2, 3, 10, 300, 3000], DEPTHS = [3, 50, 900, 5000, 100_000];

const latin = (data: Uint8Array): string => Buffer.from(data.buffer, data.byteOffset, data.length).toString('latin1');
const bytesOf = (text: string): Uint8Array<ArrayBuffer> => new Uint8Array(Buffer.from(text, 'latin1'));
const short = (text: string): string => (text.length > 70 ? `${text.slice(0, 60)}… (${text.length})` : text);

// ---- bytes ----

export function damageBytes(data: Uint8Array, { roll, say }: Pick<Work, 'roll' | 'say'>): Uint8Array {
  const out = data.slice(), place = (): number => (roll(3) ? roll(out.length) : roll(Math.min(out.length, 1024))); // heads are where it hurts
  if (!out.length) return out;
  const at = place();
  switch (roll(7)) {
    case 0: say(`cut off at ${at}`); return out.slice(0, at);
    case 1: say(`bits near ${at}`); for (let n = roll(20); n >= 0; n--) out[n ? place() : at]! ^= 1 << roll(8); return out;
    case 2: say(`bytes near ${at}`); for (let n = roll(6); n >= 0; n--) out[n ? place() : at] = pick(roll, [0, 0xff, 0x7f, 0x80, 1]); return out;
    case 3: say(`copied to ${at}`); out.copyWithin(at, place(), place()); return out;
    case 4: { const some = out.slice(at, at + 1 + roll(5000)); say(`${some.length} bytes at ${at} twice`); return new Uint8Array(Buffer.concat([out.subarray(0, at), some, out.subarray(at)])); }
    default: {
      const value = pick(roll, [0xffffffff, 0x7fffffff, 0x80000000, 0x40000000, 0x00ffffff, 0xffff, 0]), size = pick(roll, [2, 4, 4]), start = at & ~1;
      say(`${value} at ${start}`);
      for (let i = 0; i < size && start + i < out.length; i++) out[start + i] = value >>> (roll(2) ? 8 * i : 8 * (size - 1 - i));
      return out;
    }
  }
}

// ---- markup ----

const TAG = /<(\/?)([\w:.-]+)((?:[^<>"']|"[^"]*"|'[^']*')*?)(\/?)>/g, ATTRIBUTE = /([\w:.-]+)=("[^"]*"|'[^']*')/g;

interface Element { readonly start: number; readonly inside: number; readonly insideEnd: number; readonly end: number; readonly name: string }

// The element that begins at one of the tags, or nothing if it has no end.
function elementAt(text: string, from: number): Element | undefined {
  TAG.lastIndex = from;
  let depth = 0, first: RegExpExecArray | undefined;
  for (let found = TAG.exec(text); found; found = TAG.exec(text)) {
    const [whole, closes, name = '', , empty] = found, end = found.index + whole.length;
    if (!first) {
      if (closes) return undefined;
      first = found;
      if (empty) return { start: found.index, inside: end, insideEnd: end, end, name };
    }
    if (closes) depth--; else if (!empty) depth++;
    if (depth === 0) return { start: first.index, inside: first.index + first[0].length, insideEnd: found.index, end, name: first[2]! };
  }
  return undefined;
}

type Edit = (text: string, work: Pick<Work, 'roll' | 'say'>) => string;
const all = (text: string, pattern: RegExp): RegExpExecArray[] => [...text.matchAll(pattern)] as RegExpExecArray[];
const spliced = (text: string, from: number, to: number, by: string): string => text.slice(0, from) + by + text.slice(to);

// Of the kinds of elements there are each is as likely as any other, or it would always be cells that are hit.
const element = (text: string, roll: Dice): Element | undefined => {
  const places = Map.groupBy(all(text, /<[\w:.-]+/g), ([name]) => name);
  return places.size ? elementAt(text, pick(roll, pick(roll, [...places.values()])).index) : undefined;
};

const attribute = (text: string, roll: Dice): RegExpExecArray | undefined => { const found = all(text, ATTRIBUTE); return found.length ? pick(roll, found) : undefined; };

const onElement = (change: (text: string, element: Element, work: Pick<Work, 'roll' | 'say'>) => string): Edit =>
  (text, work) => { const found = element(text, work.roll); return found ? change(text, found, work) : text; };
const onValue = (change: (text: string, value: string, work: Pick<Work, 'roll' | 'say'>) => string): Edit => (text, work) => {
  const found = attribute(text, work.roll);
  if (!found) return text;
  const value = change(text, found[2]!.slice(1, -1), work);
  work.say(`${short(found[0])} → ${short(value)}`);
  return spliced(text, found.index, found.index + found[0].length, `${found[1]}="${value}"`);
};

const MARKUP: readonly Edit[] = [
  onElement((text, { start, end, name }, { say }) => { say(`<${name}> missing`); return spliced(text, start, end, ''); }),
  onElement((text, { start, end, name }, { roll, say }) => {
    const whole = text.slice(start, end), times = Math.min(pick(roll, REPEATS), Math.ceil(3e6 / whole.length));
    say(`<${name}> × ${times}`);
    return spliced(text, start, end, whole.repeat(times));
  }),
  onElement((text, { start, end, name }, { roll, say }) => {
    const other = element(text, roll);
    if (!other) return text;
    say(`<${name}> also in <${other.name}>`);
    return spliced(text, other.inside, other.inside, other.inside === other.end ? '' : text.slice(start, end));
  }),
  onElement((text, { start, inside, insideEnd, end, name }, { roll, say }) => { // in itself, so many times
    if (inside === end) return text;
    const open = text.slice(start, inside), close = text.slice(insideEnd, end), depth = Math.min(pick(roll, DEPTHS), Math.ceil(2e7 / (open.length + close.length)));
    say(`<${name}> in itself ${depth} times`);
    return spliced(text, start, end, open.repeat(depth) + text.slice(start, end) + close.repeat(depth));
  }),
  onElement((text, { start, inside, insideEnd, end, name }, { roll, say }) => { // with all that is in it
    if (inside === end) return text;
    const depth = Math.min(pick(roll, [2, 8, 60, 400]), Math.ceil(2e6 / (end - start)));
    say(`<${name}> with its content in itself ${depth} times`);
    return spliced(text, start, end, text.slice(start, insideEnd).repeat(depth) + text.slice(insideEnd, end).repeat(depth));
  }),
  onValue((_text, _value, { roll }) => pick(roll, WORDS)),
  onValue((_text, _value, { roll }) => pick(roll, WORDS)),
  onValue((_text, value, { roll }) => value.replace(/-?\d+/, () => pick(roll, NUMBERS))),
  onValue((_text, value, { roll }) => value.replace(/-?\d+/, () => pick(roll, NUMBERS))),
  onValue((text, _value, { roll }) => attribute(text, roll)![2]!.slice(1, -1)), // so that things refer to each other, and to themselves
  onValue((text, _value, { roll }) => attribute(text, roll)![2]!.slice(1, -1)),
  onValue((_text, value, { roll }) => value.repeat(pick(roll, REPEATS))),
  (text, { roll, say }) => { const found = attribute(text, roll); if (!found) return text; say(`${short(found[0])} missing`); return spliced(text, found.index, found.index + found[0].length, ''); },
  (text, { roll, say }) => {
    const texts = all(text, />([^<>]+)</g);
    if (!texts.length) return text;
    const { 0: whole, 1: value = '', index } = pick(roll, texts), by = roll(3) ? pick(roll, WORDS) : roll(2) ? value.repeat(pick(roll, REPEATS)) : '('.repeat(10_000);
    say(`text ${short(value)} → ${short(by)}`);
    return spliced(text, index + 1, index + whole.length - 1, by);
  },
  (text, { roll, say }) => { const at = roll(text.length); say(`cut off at ${at}`); return text.slice(0, at); },
];

// One name everywhere, in all the parts, becomes one that every object of JavaScript has.
function renamed(texts: readonly string[], { roll, say }: Pick<Work, 'roll' | 'say'>): readonly string[] {
  const counts = new Map<string, number>();
  for (const text of texts) for (const [, , value = ''] of text.matchAll(ATTRIBUTE)) if (value.length > 3 && !/:\/\//.test(value)) counts.set(value.slice(1, -1), (counts.get(value.slice(1, -1)) ?? 0) + 1);
  const names = [...counts].filter(([name, count]) => count > 1 && !/^(?:true|false|none|auto|left|right|center|preserve)$/.test(name));
  if (!names.length) return texts;
  const [name] = pick(roll, names), by = pick(roll, NAMES);
  say(`"${short(name)}" everywhere → ${by}`);
  return texts.map((text) => text.replaceAll(`"${name}"`, `"${by}"`));
}

// ---- other text: RTF, HTML, Markdown, CSV, formulas ----

const SEAMS = /[\\{}<>&;"'=\n*_`[\]()|,]/g;
const OPENING = ['{', '(', '[', '<div>', '<b>', '<table><tr><td>', '<ul><li>', '> ', '- ', '{\\b ', '{\\*\\x', '*', '**a', '_a ', '![', '`', '<!--', '{\\field{\\*\\fldinst ', '{\\shp{\\*\\shpinst', '\\trowd\\cellx1\\intbl ', '\\pard\\itap9999 '];

function damageText(text: string, work: Pick<Work, 'roll' | 'say'>): string {
  const { roll, say } = work, place = (): number => { SEAMS.lastIndex = roll(text.length || 1); return SEAMS.exec(text)?.index ?? text.length; };
  const from = place(), piece = text.slice(from, from + 1 + roll(roll(4) ? 60 : 5000)), at = place();
  switch (roll(8)) {
    case 0: say(`${short(piece)} missing`); return spliced(text, from, from + piece.length, '');
    case 1: { const times = Math.min(pick(roll, REPEATS), Math.ceil(3e6 / (piece.length || 1))); say(`${short(piece)} × ${times} at ${at}`); return spliced(text, at, at, piece.repeat(times)); }
    case 2: { const by = pick(roll, OPENING), depth = pick(roll, DEPTHS); say(`${by} × ${depth} at ${at}`); return spliced(text, at, at, by.repeat(depth)); }
    case 3: { const by = pick(roll, NAMES); const word = /\w{4,}/.exec(text.slice(at))?.[0]; say(`${word} → ${by}`); return word ? text.replaceAll(word, by) : text; }
    case 4: say(`cut off at ${at}`); return text.slice(0, at);
    case 5: say(`another character at ${at}`); return spliced(text, at, at + 1, String.fromCharCode(roll(256)));
    default: { const by = pick(roll, NUMBERS); say(`a number after ${at} → ${by}`); return text.slice(0, at) + text.slice(at).replace(/-?\d+/, by); }
  }
}

// ---- containers ----

const isMarkup = (data: Uint8Array): boolean => /^(?:\xef\xbb\xbf)?\s*</.test(latin(data.subarray(0, 100)));

// The directory of an archive tells other sizes and places than there are, or one entry lies within another.
function damageArchive(data: Uint8Array, { roll, say }: Pick<Work, 'roll' | 'say'>): Uint8Array {
  const out = data.slice(), view = new DataView(out.buffer), heads: number[] = [];
  for (let at = 0; at + 46 <= out.length; at++) if (view.getUint32(at, true) === 0x02014b50) heads.push(at);
  if (!heads.length) return out;
  const head = pick(roll, heads), other = pick(roll, heads), [field, name] = pick(roll, [[20, 'compressed size'], [24, 'size'], [42, 'place'], [16, 'checksum'], [10, 'method'], [28, 'length of the name'], [30, 'length of the extra field']] as const);
  const value = roll(3) ? pick(roll, [0, 1, 0xffffffff, 0x7fffffff, 0xfffffff0, 0x10000]) : view.getUint32(other + field, true);
  say(`the directory of the archive: ${name} is ${value}`);
  view.setUint32(head + field, value, true);
  return out;
}

const groupOf = (name: string): string => name.replace(/\d+/g, '#');

function anyPart<T extends { readonly name: string }>(files: readonly T[], { roll, parts }: Work): T | undefined {
  const some = files.filter(({ name }) => !name.endsWith('/') && (parts ? parts.test(name) : !/thumbnail|printerSettings/i.test(name)));
  if (!some.length) return undefined;
  const group = pick(roll, [...new Set(some.map(({ name }) => groupOf(name)))]);
  return pick(roll, some.filter(({ name }) => groupOf(name) === group));
}

function damageZip(data: Uint8Array, work: Work): Uint8Array | undefined {
  const files = [...readZip(data).values()].map((entry) => ({ name: entry.name, data: entry.read() }));
  if (!work.parts) {
    if (work.roll(15) === 0) return damageArchive(data, work);
    if (work.roll(10) === 0) {
      const markup = files.map((file) => isMarkup(file.data)), texts = renamed(files.map((file, i) => (markup[i] ? latin(file.data) : '')), work);
      return writeZip(files.map((file, i) => (markup[i] ? { name: file.name, data: bytesOf(texts[i]!) } : file)));
    }
  }
  const part = anyPart(files, work);
  if (!part) return undefined;
  const changed = damagePart(part.data, part.name, { ...work, parts: undefined, say: (what) => work.say(`${part.name}: ${what}`) });
  return writeZip(files.map((file) => (file === part ? { name: file.name, data: changed } : file)));
}

const isStream = (entry: CfbStorage | CfbStream): entry is CfbStream => 'read' in entry;
const streamsOf = (storage: CfbStorage, path = ''): { name: string; stream: CfbStream }[] =>
  [...storage.entries].flatMap(([name, entry]) => (isStream(entry) ? [{ name: path + name, stream: entry }] : streamsOf(entry, `${path}${name}/`)));

function damageCompound(data: Uint8Array, work: Work): Uint8Array | undefined {
  const root = readCfb(data), streams = streamsOf(root);
  // Most of what there is to be wrong is in the main streams.
  const main = streams.filter(({ name }) => /^(?:WordDocument|[01]Table|Data|Workbook|Book|PowerPoint Document|Pictures|Current User|Equation Native|VisioDocument)$/.test(name));
  const part = work.parts || !main.length || !work.roll(5) ? anyPart(streams, work) : pick(work.roll, main);
  if (!part) return undefined;
  const changed = damagePart(part.stream.read(), part.name, { ...work, parts: undefined, say: (what) => work.say(`${part.name}: ${what}`) });
  const rebuilt = (storage: CfbStorage): CfbStorage => ({
    ...storage, entries: new Map([...storage.entries].map(([name, entry]) => [name, !isStream(entry) ? rebuilt(entry) : entry === part.stream ? { ...entry, size: changed.length, read: () => new Uint8Array(changed) } : entry])),
  });
  return writeCfb(rebuilt(root));
}

function damagePart(data: Uint8Array, name: string, work: Work): Uint8Array {
  if (isZip(data) || isCfb(data)) try { return (isZip(data) ? damageZip(data, work) : damageCompound(data, work)) ?? data; } catch { return damageBytes(data, work); }
  if (name === 'VisioDocument' && work.roll(12)) return damageDrawing(data, work, damageBytes);
  const records = RECORDS.find(({ of }) => of.test(name));
  if (records && work.roll(8)) return damageRecords(data, records, work);
  if (isMarkup(data) && work.roll(12)) return bytesOf(pick(work.roll, MARKUP)(latin(data), work));
  return work.roll(8) && !/[\0-\x08]/.test(latin(data.subarray(0, 2000))) ? bytesOf(damageText(latin(data), work)) : damageBytes(data, work);
}

// Nothing if the file has no such parts.
export function damage(data: Uint8Array, name: string, roll: Dice, parts?: RegExp): { data: Uint8Array; what: string } | undefined {
  const said: string[] = [], work: Work = { roll, parts, say: (what) => said.push(what) };
  let out: Uint8Array | undefined = data;
  for (let n = roll(3) ? 1 : 2 + roll(3); n > 0 && out; n--) {
    if (isZip(out)) out = roll(30) || parts ? damageZip(out, work) : damageBytes(out, work);
    else if (isCfb(out)) out = roll(30) || parts ? damageCompound(out, work) : damageBytes(out, work);
    else if (isMarkup(out) && !roll(8)) out = bytesOf(renamed([latin(out)], work)[0]!);
    else out = damagePart(out, name, work);
  }
  return out && { data: out, what: said.join('; ') };
}

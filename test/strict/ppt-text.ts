// The texts of a PowerPoint file, as [MS-PPT] 2.9 demands them: runs of formatting that add up to the text, values that there
// are, marks that stand where the text has one.
import type { ArtRecord, Tell } from './art.ts';
import { i16, u16, u32 } from './values.ts';

export interface Texts { readonly fonts: number; readonly weights?: Weights | undefined; link(record: ArtRecord): void }
export type Weights = readonly (readonly number[] | undefined)[]; // whether each level of each kind of text is bold (1) and italic (2)

const HEADER = 3999, CHARS = 4000, STYLE = 4001, LEVELS = 4002, RULER = 4006, BYTES = 4008, SPECIAL = 4010, PLACE = 4063, ACTION = 4082, MARKS = new Set([4056, 4087, 4088, 4089, 4090, 4117]);
const DEEPEST = 4, KINDS = 8, MARK = 0x2a, NO_FONT = 0xffff; // which PowerPoint writes too
const WIDEST = 13824; // 24 inches. [MS-PPT] has no limit for margins; the widest in files of PowerPoint are 13

export function checkText(records: readonly ArtRecord[], texts: Texts, tell: Tell): void {
  const [header] = records, chars = records.find(({ type }) => type === CHARS)?.data, bytes = records.find(({ type }) => type === BYTES)?.data;
  if (!header) return;
  if (header.type !== HEADER || header.data.length !== 4 || u32(header.data) > KINDS || u32(header.data) === 3) tell('A text does not begin with what kind it is', header.type);
  if (chars && bytes) tell('A text is there twice');
  if (chars && chars.length % 2) tell('A text has half a character', chars.length);
  const length = chars ? chars.length >> 1 : bytes?.length ?? 0, at = (i: number): number => (chars ? u16(chars, i * 2) : bytes?.[i] ?? 0);
  for (const { type, data } of records) {
    if (type === STYLE) checkStyle(data, length + 1, texts.fonts, tell, texts.weights?.[u32(header.data)]);
    else if (type === LEVELS) checkRuns(new Bytes(data), length + 1, 'The levels of a text', tell, (run) => { if (run.u16() > DEEPEST) tell('A paragraph is on a level that there is not'); });
    else if (type === SPECIAL) checkRuns(new Bytes(data), length + 1, 'The languages of a text', tell, special);
    else if (type === RULER) checkRuler(new Bytes(data), tell);
    else if (type === PLACE && (u32(data) >= u32(data, 4) || u32(data, 4) > length + 1)) tell('A link is on characters that are not there', `${u32(data)} to ${u32(data, 4)} of ${length}`);
    else if (MARKS.has(type) && at(u32(data)) !== MARK) tell('What fills in a number or date is where the text has no mark', `${type} at ${u32(data)}`);
  }
  records.filter(({ type }) => type === ACTION).forEach((record) => texts.link(record));
}

class Bytes {
  at = 0;
  readonly data: Uint8Array;
  constructor(data: Uint8Array) { this.data = data; }
  skip(bytes: number): void { this.at += bytes; }
  get left(): number { return this.data.length - this.at; }
  u16(): number { this.at += 2; return u16(this.data, this.at - 2); }
  i16(): number { this.at += 2; return i16(this.data, this.at - 2); }
  u32(): number { this.at += 4; return u32(this.data, this.at - 4); }
}

function checkRuns(data: Bytes, length: number, what: string, tell: Tell, read: (run: Bytes, end: number) => void, isAll = true): void {
  let end = 0;
  while (end < length && data.left > 0) { end += data.u32(); read(data, end); }
  if (end !== length || data.at > data.data.length || (isAll && data.left)) tell(`${what} do not add up to it`, `${end} of ${length}, ${data.left} bytes left`);
}

const special = (run: Bytes): void => {
  const mask = run.u32();
  for (const [bit, size] of [[1, 2], [2, 2], [4, 2], [0x40, 2], [0x20, 4]] as const) if (mask & bit) run.skip(size);
  if (mask & 0x200) run.skip(run.u32() * 4);
};

// PowerPoint 2021 takes bold and italic for the opposite of what the style says as soon as a text says either, whatever it says.
// Of 326 files of PowerPoint 2 do that, and a few more on the mark of an empty text.
function checkStyle(data: Uint8Array, length: number, fonts: number, tell: Tell, weights?: readonly number[]): void {
  const bytes = new Bytes(data), levels: { readonly end: number; readonly level: number }[] = [];
  checkRuns(bytes, length, 'The formats of paragraphs', tell, (run, end) => {
    const level = run.u16();
    if (level > DEEPEST) tell('A paragraph is on a level that there is not');
    levels.push({ end, level });
    paragraph(run, fonts, tell);
  }, false);
  let start = 0;
  checkRuns(bytes, length, 'The formats of characters', tell, (run, end) => {
    const { said, weight } = character(run, fonts, tell), usual = weights?.[levels.find((one) => start < one.end)?.level ?? 0];
    if (usual !== undefined && start < length - 1 && said & ~(weight ^ usual)) tell('A text says that it is bold or italic, or not, as its style does', `${weight} for ${said} at ${start}`);
    start = end;
  });
}

// How texts of a kind look on each level: kinds that begin as another one does name the level.
export function checkMasterStyle({ instance: kind, data }: ArtRecord, fonts: number, tell: Tell, like: readonly number[] = []): number[] {
  const bytes = new Bytes(data), levels = bytes.u16(), weights = [...like];
  if (kind > KINDS || kind === 3) tell('A style is for a kind of text that there is not', kind);
  if (levels > DEEPEST + 1) tell('A style has more than five levels', levels);
  for (let level = 0; level < Math.min(levels, DEEPEST + 1); level++) {
    if (kind > 4 && bytes.u16() !== level) tell('A style does not name its levels in order', kind);
    paragraph(bytes, fonts, tell);
    const { said, weight } = character(bytes, fonts, tell);
    weights[level] = ((like[level] ?? weights[level - 1] ?? 0) & ~said) | weight;
  }
  if (bytes.left) tell('A style has another length than what is in it', `${bytes.left} of kind ${kind}`);
  return weights;
}

const inside = (value: number, low: number, high: number, what: string, tell: Tell): void => { if (value < low || value > high) tell(`A format has a value that it may not have`, `${what} ${value}`); };
const color = (run: Bytes, tell: Tell): void => { const index = run.u32() >>> 24; if (index > 7 && index < 0xfe) tell('A color is of a number that there is not', index); };
const font = (run: Bytes, fonts: number, tell: Tell): void => { const index = run.u16(); if (index >= fonts && index !== NO_FONT) tell('A font is not in the list', `${index} of ${fonts}`); };

function paragraph(run: Bytes, fonts: number, tell: Tell): void {
  const mask = run.u32(), has = (bit: number): boolean => (mask & (2 ** bit)) !== 0;
  if (mask & 0xffc00200) tell('A format of paragraphs says something that there is not', mask.toString(16));
  if (mask & 15) run.u16();
  if (has(7)) run.u16();
  if (has(4)) font(run, fonts, tell);
  if (has(6)) { const size = run.i16(); inside(size, size < 0 ? -4000 : 25, 400, 'the size of a bullet', tell); }
  if (has(5)) color(run, tell);
  if (has(11)) inside(run.u16(), 0, 6, 'alignment', tell);
  for (const bit of [12, 13, 14]) if (has(bit)) inside(run.i16(), -13200, 13200, 'space', tell);
  for (const bit of [8, 10]) if (has(bit)) inside(run.i16(), -WIDEST, WIDEST, 'indent', tell);
  if (has(15)) inside(run.i16(), 0, WIDEST, 'tabs', tell);
  if (has(20)) run.skip(run.u16() * 4);
  if (has(16)) inside(run.u16(), 0, 3, 'the place of characters on their line', tell);
  if (mask & 0xe0000) run.u16();
  if (has(21)) inside(run.u16(), 0, 1, 'direction', tell);
}

function character(run: Bytes, fonts: number, tell: Tell): { readonly said: number; readonly weight: number } {
  const mask = run.u32(), has = (bit: number): boolean => (mask & (2 ** bit)) !== 0;
  if (mask & 0xff100000) tell('A format of characters says something that there is not', mask.toString(16));
  const said = mask & 3, weight = mask & 0xffff ? run.u16() & said : 0;
  for (const bit of [16, 21, 22, 23]) if (has(bit)) font(run, fonts, tell);
  if (has(17)) inside(run.i16(), 1, 4000, 'size', tell);
  if (has(18)) color(run, tell);
  if (has(19)) inside(run.i16(), -100, 100, 'the height of characters', tell);
  return { said, weight };
}

function checkRuler(ruler: Bytes, tell: Tell): void {
  const mask = ruler.u32();
  if (mask & 2) inside(ruler.u16(), 0, 5, 'levels', tell);
  if (mask & 1) ruler.u16();
  if (mask & 4) ruler.skip(ruler.u16() * 4);
  for (let level = 0; level < 5; level++) for (const bit of [3, 8]) if (mask & (1 << (bit + level))) inside(ruler.i16(), -WIDEST, WIDEST, 'indent', tell);
  if (ruler.left) tell('A ruler has another length than what is in it', ruler.left);
}

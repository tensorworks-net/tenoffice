// What a stranger may do to a Word document: anything anywhere, by operations that are whole but make no sense, or little.
// For src/word/edit/fits.fuzz.test.ts and test/word-strangers.corpus.ts.
import type { Op, Path } from '../src/core/document/op.ts';
import { embedAt, embeds, isRichText, textLength, type RichText } from '../src/core/text/text.ts';
import { loadPainters, layoutDocument, paintPage } from '../src/word/layout/index.ts';
import type { Fonts } from '../src/core/fonts/fonts.ts';
import type { WordDocument } from '../src/word/model.ts';
import { fits } from '../src/word/edit/fits.ts';
import { read, write, type WordFormat } from '../src/word/index.ts';
import { pick, type Dice } from './dice.ts';

type Bag = Readonly<Record<string, unknown>>;
const isBag = (value: unknown): value is Bag => typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Uint8Array);

const JUNK: readonly unknown[] = [undefined, null, true, false, 0, 1, -1, 0.5, 7, 255, 1e5, 1e9, -1e9, 1e300, '', 'x', '0', 'auto', 'constructor', '__proto__', '<', '\u0000', '\ud800', '%1.%2', [], {}, [0], ['x'], [[]], [{}], { type: 'solid' }, { type: 'none' }, { type: 'table' }, { blocks: [] },
  { blocks: [{ type: 'paragraph', props: {}, content: [] }] }, { rgb: 'zz' }, { theme: 'x' }, { percent: 0 }];

// All values in a document, and all names of properties, to put them where they do not belong.
export interface Parts { readonly values: readonly unknown[]; readonly names: readonly string[] }
export function partsOf(document: WordDocument): Parts {
  const values: unknown[] = [], names = new Set<string>();
  const walk = (value: unknown): void => {
    if (values.length < 50_000) values.push(value);
    if (Array.isArray(value)) value.forEach(walk);
    else if (isBag(value)) for (const [name, inner] of Object.entries(value)) (names.size < 2000 && names.add(name), walk(inner));
  };
  walk(document);
  return { values, names: [...names] };
}

export function junk(roll: Dice, { values }: Parts, old?: unknown): unknown {
  const way = roll(6);
  if (way < 3 || old === undefined) return way === 0 ? structuredClone(pick(roll, values)) : pick(roll, JUNK);
  if (typeof old === 'number') return pick(roll, [-old, 0, old * 1000, old + 0.5, 1e9, String(old)]);
  return changed(old, roll, (inner) => (typeof inner === 'number' && roll(2) ? pick(roll, [-inner, 0, inner * 1000, 1e9, -1e9]) : roll(3) ? pick(roll, JUNK) : structuredClone(pick(roll, values))));
}

// A copy with one of its parts replaced, or without it.
function changed(value: unknown, roll: Dice, by: (old: unknown) => unknown): unknown {
  const keys = isBag(value) || Array.isArray(value) ? Object.keys(value) : [];
  if (!keys.length || roll(5) === 0) return by(value);
  const key = pick(roll, keys), inner = changed((value as Bag)[key], roll, by);
  if (Array.isArray(value)) return inner === undefined ? value.toSpliced(Number(key), 1) : value.with(Number(key), inner);
  const result = { ...(value as Bag) };
  if (inner === undefined) delete result[key];
  else result[key] = inner;
  return result;
}

export function damage(document: WordDocument, roll: Dice, parts: Parts): Op {
  let at: unknown = document;
  const path: (string | number)[] = [];
  for (;;) {
    if (isRichText(at)) {
      const within = [...embeds(at)].map(({ offset }) => offset);
      if (!within.length || roll(2)) return inText(path, at, roll, parts);
      path.push(pick(roll, within));
      at = embedAt(at, path.at(-1) as number);
      continue;
    }
    const keys = Array.isArray(at) ? at.map((_, i) => i) : Object.keys(at as Bag).filter((key) => key !== 'kind');
    const inner = keys.length ? pick<string | number>(roll, keys) : undefined, next = inner === undefined ? undefined : (at as Record<string | number, unknown>)[inner];
    if (inner !== undefined && (isBag(next) || Array.isArray(next)) && (path.length < 1 || roll(6))) {
      path.push(inner);
      at = next;
      continue;
    }
    if (Array.isArray(at)) {
      const place = roll(at.length + 1), remove = Math.min(roll(3), at.length - place), old = at[place] ?? at[0];
      return { path, at: place, remove, insert: roll(3) ? [junk(roll, parts, old)].filter((item) => item !== undefined) : [] };
    }
    const key = inner === undefined || roll(4) === 0 ? pick(roll, parts.names) : inner;
    return { path: [...path, key], set: junk(roll, parts, (at as Bag)[key]) };
  }
}

function inText(path: Path, text: RichText, roll: Dice, parts: Parts): Op {
  const length = textLength(text), at = roll(length + 1), rest = Math.min(1 + roll(4), length - at), look = (): object => ({ [pick(roll, LOOKS)]: junk(roll, parts) ?? null });
  const before = at ? [{ retain: at }] : [], old = [...embeds(text)].map(({ embed }) => embed), way = roll(4);
  if (way === 0 && rest) return { path, delta: [...before, { delete: rest }] };
  if (way === 1 && rest) return { path, delta: [...before, { retain: rest, ...(roll(2) ? { props: look() } : { paragraph: look() }) }] };
  if (way === 2) return { path, delta: [...before, { insert: pick(roll, ['x', '\n', 'a\nb', '\t', '\f', '\v', '\u200f', '\u05d0', '\ud800']), props: look() }] };
  return { path, delta: [...before, { insert: junk(roll, parts, old.length ? pick(roll, old) : { type: pick(roll, TYPES) }) as never }] };
}
const TYPES = ['table', 'drawing', 'fieldStart', 'fieldEnd', 'footnote', 'endnote', 'noteMark', 'bookmarkStart', 'commentStart', 'commentEnd', 'controlStart', 'controlEnd', 'math', 'ruby', 'positionedTab', 'clearingBreak', 'separator', 'moveFromStart', 'raw', 'field', 'x'];
const LOOKS = ['style', 'font', 'size', 'bold', 'underline', 'color', 'fill', 'outline', 'effects', 'shading', 'border', 'caps', 'script', 'raise', 'spacing', 'scale', 'kerning', 'fitText', 'eastAsianLayout', 'emphasis', 'language', 'link', 'inserted',
  'formatChange', 'extra', 'align', 'indentStart', 'indentFirst', 'spaceBefore', 'lineSpacing', 'tabs', 'borderTop', 'list', 'bullet', 'level', 'outlineLevel', 'defaultTabSize', 'frame', 'section', 'conditional', 'x'];

// Where a document itself is not what is let through, as deep as it can be told.
export function misfits(document: WordDocument): string[] {
  const found: string[] = [];
  const walk = (value: unknown, place: readonly string[]): boolean => {
    if (place.length && fits(place, value)) return false;
    const inner = isRichText(value) ? [
      ...[...embeds(value)].map(({ embed }) => walk(embed, [...place, '*'])),
      ...value.blocks.flatMap((block) => ('content' in block ? [
        ...Object.entries(block.props).map(([key, look]) => walk(look, [...place, 'paragraph', key])),
        ...block.content.flatMap(({ props }) => Object.entries(props).map(([key, look]) => walk(look, [...place, 'props', key]))),
      ] : [])),
    ] : Array.isArray(value) ? value.map((item) => walk(item, [...place, '*']))  : isBag(value) ? Object.entries(value).map(([key, item]) => key !== 'type' && (place.length || key !== 'kind') && walk(item, [...place, key])) : [];
    if (place.length && !inner.includes(true)) found.push(`${place.join('/')}: ${JSON.stringify(value)?.slice(0, 200)}`);
    return true;
  };
  walk(document, []);
  return found;
}

const FORMATS: readonly WordFormat[] = ['docx', 'odt', 'rtf', 'doc', 'html', 'md', 'txt'];

// Lays it out, paints it, writes it and reads that again. What is wrong is an error.
export async function use(document: WordDocument, fonts: Fonts, formats: readonly WordFormat[] = FORMATS): Promise<void> {
  const stage = async (name: string, work: () => unknown): Promise<void> => {
    const start = performance.now();
    try { await work(); } catch (error) { throw new Error(`${name}: ${(error as Error).message}`, { cause: error }); }
    const time = performance.now() - start;
    if (time > 5000) throw new Error(`${name}: it takes ${Math.round(time)} ms`);
  };
  await stage('layout', async () => {
    const layout = layoutDocument(document, { fonts, ...await loadPainters(document) }).finish();
    for (const page of layout.pages.slice(0, 20)) paintPage(layout.context, page);
  });
  for (const format of formats) {
    let data = new Uint8Array();
    await stage(format, async () => { data = await write(document, format); });
    if (!['txt', 'md'].includes(format)) await stage(`${format}, read again`, () => read(data));
  }
}

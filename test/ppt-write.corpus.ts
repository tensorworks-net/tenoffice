// Writes presentations of the corpus as .ppt, reads what was written and shows what came out otherwise:
//   ./dev node test/ppt-write.corpus.ts [part of the path] [--from ppt|pptx] [--sample 40] [--seed 1] [--part 1/4] [--seconds 900] [--most 20] [--show part.of.a.key]
// `--progress` names each file on stderr before it is its turn: the last one is where the program itself crashed.
// Ids are not compared, for shapes get new numbers, but what refers to them is.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { scaleInGroup } from '../src/core/drawing/geometry/transform.ts';
import type { Drawing, Group } from '../src/core/drawing/model.ts';
import { DocumentError } from '../src/core/error.ts';
import { closeGroup } from '../src/core/ole/art/index.ts';
import type { Presentation } from '../src/slides/model.ts';
import { read } from '../src/slides/ppt/read.ts';
import { write } from '../src/slides/ppt/write.ts';
import { read as readPptx } from '../src/slides/pptx/read.ts';
import { corpus } from '../tools/documents.ts';
import { LAB } from '../tools/corpus/source.ts';

const { values: { from, sample, seed, part, seconds, progress, most, show }, positionals: [wanted = ''] } = parseArgs({
  allowPositionals: true,
  options: { from: { type: 'string', default: 'ppt' }, sample: { type: 'string', default: '100000' }, seed: { type: 'string', default: '1' }, part: { type: 'string', default: '1/1' }, seconds: { type: 'string', default: '1000000' }, progress: { type: 'boolean', default: false }, most: { type: 'string', default: '40' }, show: { type: 'string' } },
});
const pattern = from === 'ppt' ? /\.(ppt|pps|pot)$/i : /\.(pptx|pptm|potx|ppsx)$/i;
let state = Number(seed);
const random = (): number => (state = (state * 48271) % 0x7fffffff) / 0x7fffffff;
const documents = (await corpus()).filter(({ path }) => pattern.test(path) && path.includes(wanted)).map((each) => [random(), each] as const).toSorted((a, b) => a[0] - b[0]).slice(0, Number(sample)).map(([, each]) => each);

type Values = Readonly<Record<string, unknown>>;
const isObject = (value: unknown): value is Values => typeof value === 'object' && value !== null;
// {} and [] say as much as nothing at all.
const says = (value: unknown): boolean => value !== null && value !== undefined && !(isObject(value) && !(value instanceof Uint8Array) && Object.values(value).every((each) => !says(each)));

// What names of these lead to is compared in place of the names, once for each pair.
const REFERENCES: Readonly<Record<string, string>> = { media: 'media', data: 'media', picture: 'media', svg: 'media', sound: 'media', part: 'media', layout: 'layouts', master: 'masters', theme: 'themes' };

class Differences {
  readonly found = new Map<string, { count: number; readonly files: Set<string>; example: string }>();
  #ids = new Map<unknown, unknown>();
  #seen = new Set<string>();
  #models: readonly [Values, Values] = [{}, {}];

  compareAll(first: Values, second: Values, file: string): void {
    [this.#ids, this.#seen, this.#models] = [new Map(), new Set(), [first, second]];
    const { media: _, layouts: __, masters: ___, themes: ____, ...a } = first, { media: _____, layouts: ______, masters: _______, themes: ________, ...b } = second;
    this.compare(a, b, [], file);
  }
  // Which drawing became which.
  #match(a: unknown, b: unknown): void {
    if (!isObject(a) || !isObject(b) || a instanceof Uint8Array) return;
    if (typeof a['id'] === 'string') this.#ids.set(a['id'], b['id']);
    for (const key of Object.keys(a)) if (key !== 'timing') this.#match(a[key], b[key]); // steps of an animation have numbers of their own
  }
  compare(a: unknown, b: unknown, path: readonly string[], file: string): void {
    if (path.length === 2 && /^(slides|masters|layouts)$/.test(path[0]!) && isObject(a) && isObject(b)) {
      const around = this.#ids; // numbers are unique on their slide only
      this.#ids = new Map();
      this.#match(a, b);
      this.#compare(a, b, path, file);
      this.#ids = around;
    } else this.#compare(a, b, path, file);
  }
  #compare(a: unknown, b: unknown, path: readonly string[], file: string): void {
    if (path[0] === 'media' && path[2] === 'name') return;
    if (typeof a === 'string' && typeof b === 'string') {
      const last = path.at(-1) ?? '', within = path.at(-2), of = (within === 'parts' ? 'media' : REFERENCES[last]) ?? (within === 'masterOrder' ? 'masters' : within === 'layouts' ? 'layouts' : undefined);
      const [one, other] = [a, b].map((name, i) => (of ? (this.#models[i]![of] as Values | undefined)?.[name] : undefined));
      if (of && one !== undefined && other !== undefined) {
        const pair = `${of}\0${a}\0${b}`;
        if (this.#seen.has(pair)) return;
        this.#seen.add(pair);
        this.compare(one, other, [of, a], file);
        return;
      }
    }
    if (Object.is(a, b) || (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) < 0.13) || (!says(a) && !says(b))) return;
    if (a instanceof Uint8Array && b instanceof Uint8Array ? a.length === b.length && a.every((value, i) => value === b[i]) : isObject(a) && isObject(b) && Array.isArray(a) === Array.isArray(b)) {
      if (a instanceof Uint8Array) return;
      const [one, other] = [a as Values, b as Values];
      if (Array.isArray(a) && a.findLastIndex(says) !== (b as unknown as unknown[]).findLastIndex(says)) this.#note([...path, 'length'], a.length, one, other, file);
      else for (const key of new Set([...Object.keys(one), ...Object.keys(other)])) if (key !== 'id') this.compare(one[key], other[key], [...path, key], file);
      return;
    }
    if (typeof a === 'string' && this.#ids.has(a) && this.#ids.get(a) === b) return;
    this.#note(path, undefined, a, b, file);
  }
  #note(path: readonly string[], _: unknown, a: unknown, b: unknown, file: string): void {
    const key = path.map((each) => (/^\d+$/.test(each) ? '#' : each)).join('.').replaceAll('children.#.', '').replace(/(media|kept|themes|masters|layouts|tableStyles|commentAuthors)\.[^.]+(\.\w+)?/, '$1.*$2');
    const known = this.found.get(key) ?? { count: 0, files: new Set(), example: '' };
    this.found.set(key, known);
    known.count++;
    const text = (value: unknown): string => (JSON.stringify(value, (_key, each: unknown) => (each instanceof Uint8Array ? `${each.length} bytes` : each)) ?? 'nothing').slice(0, 400);
    if (!known.files.has(file) && known.files.size < (show === undefined ? 1 : 12)) known.example += `\n      ${file} ${path.join('.')}\n        ${text(a)}\n        ${text(b)}`;
    known.files.add(file);
  }
}

// The same, looking the same: groups with the coordinates that the format has for them, and on layouts first what is their
// own, for a file does not say where that is among the placeholders.
const closed = (drawing: Drawing): Drawing => (drawing.type === 'group' ? onPage(closeGroup(drawing)) : drawing);
function onPage(group: Group): Group {
  const { rotation: _, flipH: __, flipV: ___, ...inner } = group.frame ?? group.inner;
  return { ...group, inner, children: group.children.map((child) => {
    const { x, y, ...frame } = scaleInGroup(child.frame ?? group.inner, group), placed = { ...child, frame: { ...frame, x: x + inner.x, y: y + inner.y } };
    return placed.type === 'group' ? onPage(placed) : placed;
  }) };
}
function alike({ properties: _, kept: __, ...presentation }: Presentation): Values {
  const layouts = Object.entries(presentation.layouts).map(([id, { shapes, ...layout }]) =>
    [id, { ...layout, shapes: [...shapes.filter(({ placeholder }) => !placeholder), ...shapes.filter(({ placeholder }) => placeholder)].map(closed) }]);
  const slides = presentation.slides.map((slide) => ({ ...slide, shapes: slide.shapes.map(closed) }));
  const masters = Object.entries(presentation.masters).map(([id, master]) => [id, { ...master, shapes: master.shapes.map(closed) }]);
  return { ...presentation, layouts: Object.fromEntries(layouts), masters: Object.fromEntries(masters), slides };
}

const differences = new Differences(), outcomes = new Map<string, string[]>(), notes = new Map<string, string[]>(), same: string[] = [];
const note = (map: Map<string, string[]>, key: string, path: string): void => void map.set(key, [...new Set([...map.get(key) ?? [], path])]);
const [turn = 1, turns = 1] = part.split('/').map(Number);
for (const { path, password } of documents.filter((_, i) => i % turns === turn - 1)) {
  if (performance.now() > Number(seconds) * 1000) break; // what was found until then is shown
  if (progress) console.error(path);
  let first: Presentation;
  try {
    first = await (from === 'ppt' ? read : readPptx)(new Uint8Array(readFileSync(join(LAB, 'corpus', path))), { ...(password !== undefined && { password }) });
  } catch (error) {
    note(outcomes, error instanceof DocumentError ? 'cannot be read' : 'FAILED to read', path);
    continue;
  }
  try {
    const written = await write(first, { onWarning: ({ message }) => note(notes, `lost: ${message.replace(/\d+/g, 'N')}`, path) });
    const second = read(written, { onWarning: ({ message }) => note(notes, `on reading again: ${message.replace(/\d+/g, 'N')}`, path) }), before = differences.found.size;
    const counts = [...differences.found.values()].reduce((sum, { count }) => sum + count, before);
    differences.compareAll(alike(first), alike(second), path);
    if ([...differences.found.values()].reduce((sum, { count }) => sum + count, before) === counts) same.push(path);
    note(outcomes, 'written and read again', path);
  } catch (error) {
    note(outcomes, `FAILED: ${error instanceof Error ? error.stack?.split('\n').slice(0, 4).join(' ') : error}`, path);
  }
}
const list = (map: Map<string, string[]>): string => [...map].toSorted((a, b) => b[1].length - a[1].length).map(([key, paths]) => `${String(paths.length).padStart(5)} ${key}  ${paths.slice(0, 3).join(', ')}`).join('\n');
console.log(`${[...outcomes.values()].flat().length} files, ${same.length} come out the same\n${list(outcomes)}\n\n${list(notes)}\n`);
const found = [...differences.found].filter(([key]) => !show || key.includes(show)).toSorted((a, b) => b[1].files.size - a[1].files.size || b[1].count - a[1].count);
for (const [key, { count, files, example }] of found.slice(0, Number(most))) console.log(`${String(files.size).padStart(4)} files ${String(count).padStart(6)} times  ${key}${example}`);

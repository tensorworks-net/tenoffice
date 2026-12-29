// Drawings at random: read, changed with the commands of the editor, written, read again. What was not changed is as it was, what was
// changed is there afterwards, and others can go by what is written.
import { expect, test } from 'vitest';
import { dice, pick, type Dice } from '../../../test/dice.ts';
import { applyAll } from '../../core/document/op.ts';
import { toBoard } from '../board.ts';
import { fixedFonts } from '../../core/fonts/fixed-fonts.ts';
import { randomDrawing, randomEdit } from '../edit/testing.ts';
import { validate } from '../edit/index.ts';
import { measuring, pages } from '../layout/index.ts';
import type { VisioDocument, VisioShape } from '../model.ts';
import type { Given } from './testing.ts';
import { dataOf, everything, fileOf, randomFile } from './testing.ts';
import { readDrawing } from './read.ts';
import { drawn, writeDrawing } from './write.ts';

const COUNT = Number(process.env['FUZZ'] ?? 60), FIRST = Number(process.env['SEED'] ?? 1);
const measure = measuring({ fonts: fixedFonts() });
const seeds = Array.from({ length: COUNT }, (_, i) => FIRST + i);
const parsed = (data: Uint8Array): { readonly elements: readonly Given[]; readonly files: Given } => JSON.parse(new TextDecoder().decode(data)) as never;

const bare = (shape: VisioShape): VisioShape => { const { own: _, shapes, ...rest } = shape; return { ...rest, ...(shapes && { shapes: shapes.map(bare) }) }; };
const withoutOwn = ({ own: _, pages, ...drawing }: VisioDocument): VisioDocument => ({ ...drawing, pages: pages.map((page) => ({ ...page, shapes: page.shapes.map(bare) })) });

const LOOKS = ['type', 'strokeColor', 'backgroundColor', 'fillStyle', 'strokeStyle', 'strokeWidth', 'roughness', 'startArrowhead', 'endArrowhead', 'originalText', 'name', 'link', 'fontSize', 'fontFamily', 'textAlign', 'autoResize'], PLACES = ['x', 'y', 'width', 'height', 'opacity'];
// What the elements look like, without what they are called.
const looksOf = (drawing: VisioDocument): readonly Given[] => drawn(withoutOwn(drawing)).entries.filter(({ element }) => !/^(?:https?:|mailto:|#)/.test(String(element['originalText']))).map(({ element }) => ({ // the text of a page of the web is its address
  ...Object.fromEntries(LOOKS.map((key) => [key, key === 'name' && element['type'] === 'frame' ? element[key] ?? 'Frame' : element[key]])), ...Object.fromEntries(PLACES.map((key) => [key, Number(element[key]) + leftOf(element, key)])), points: Array.isArray(element['points']) ? element['points'].length : 0,
}));
// What is seen through may say so by its color or by its opacity, if there is nothing but its line.
const opaque = (one: Given): Given => {
  const { strokeColor, backgroundColor, opacity } = one, through = /^#([0-9a-f]{6})([0-9a-f]{2})$/i.exec(String(strokeColor));
  return backgroundColor === 'transparent' ? { ...one, fillStyle: undefined, ...(through && { strokeColor: `#${through[1]}`, opacity: Number(opacity) * parseInt(through[2]!, 16) / 255 }) } : one;
};
// A line begins at its first point, and all others at their upper left.
const leftOf = ({ points }: Given, key: string): number => (Array.isArray(points) && (key === 'x' || key === 'y') ? Math.min(...points.map((point: readonly number[]) => point[key === 'x' ? 0 : 1]!)) : 0);
const isMeasured = (one: Given): boolean => one['type'] === 'text' && one['autoResize'] === true; // by other fonts than those of whoever wrote the file
const isPlain = ({ type }: Given): boolean => type === 'rectangle' || type === 'diamond', isHeadless = (one: Given): boolean => !one['startArrowhead'] && !one['endArrowhead'], isLine = ({ type }: Given): boolean => type === 'line' || type === 'arrow';
// Nobody can tell a line around a rectangle from a rectangle.
const isAlike = (a: Given, b: Given): boolean => (isLine(a) && isLine(b) && isHeadless(a) && isHeadless(b)) || (a['type'] === 'line' && Number(a['points']) === 5 && isPlain(b)) || (b['type'] === 'line' && Number(b['points']) === 5 && isPlain(a))
  || (a['type'] === 'line' && Number(a['points']) > 8 && b['type'] === 'ellipse'); // of so many corners that it is round
const near = (a: unknown, b: unknown): boolean => (typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) <= 0.45 : a === b);
function differences(a: readonly Given[], b: readonly Given[]): string[] {
  if (a.length !== b.length) return [`${a.length} elements, then ${b.length}: ${a.map((one) => one['type']).join(' ')} / ${b.map((one) => one['type']).join(' ')}`];
  return a.map(opaque).flatMap((one, i) => Object.keys(one).filter((key) => !near(one[key], opaque(b[i]!)[key]) && !(isMeasured(one) && ['x', 'y', 'width', 'height'].includes(key)) && !(isAlike(one, b[i]!) && ['type', 'points', 'startArrowhead', 'endArrowhead'].includes(key))).map((key) => `${i} ${String(one['type'])} ${key}: ${String(one[key])} / ${String(b[i]![key])}`));
}

const NEEDED = ['id', 'type', 'x', 'y', 'width', 'height', 'angle', 'strokeColor', 'backgroundColor', 'fillStyle', 'strokeWidth', 'strokeStyle', 'roughness', 'opacity', 'groupIds', 'seed', 'version', 'versionNonce', 'isDeleted', 'updated', 'locked'];
function faults(elements: readonly Given[]): string[] {
  const wrong: string[] = [], real = elements.filter((one) => one && typeof one === 'object' && one['type'] !== 'hologram' && one['type'] !== undefined), ids = new Map(real.map((one) => [one['id'], one]));
  if (ids.size !== real.length) wrong.push('two have the same id');
  let last = '';
  for (const one of real) {
    for (const key of NEEDED) if (one[key] === undefined || (typeof one[key] === 'number' && !Number.isFinite(one[key]))) wrong.push(`${String(one['id'])} has no ${key}`);
    for (const key of ['startBinding', 'endBinding']) { const binding = one[key] as Given | null | undefined; if (binding && !ids.has(binding['elementId'])) wrong.push(`${String(one['id'])} is bound to nothing`); }
    for (const other of (one['boundElements'] ?? []) as readonly Given[]) if (!ids.has(other['id'])) wrong.push(`${String(one['id'])} speaks of ${String(other['id'])}`);
    if (typeof one['containerId'] === 'string' && !((ids.get(one['containerId'])?.['boundElements'] ?? []) as readonly Given[]).some((other) => other['id'] === one['id'])) wrong.push(`${String(one['id'])} is not known to what it stands in`);
    if (typeof one['index'] === 'string') { if (one['index'] <= last) wrong.push(`${String(one['index'])} after ${last}`); last = one['index']; }
  }
  return wrong;
}

test('what was not changed is written as it was', { timeout: 600_000 }, () => {
  for (const seed of seeds) {
    const data = dataOf(randomFile(dice(seed)));
    expect(new TextDecoder().decode(writeDrawing(readDrawing(data))), `seed ${seed}`).toBe(new TextDecoder().decode(data));
  }
});

const JUNK: readonly unknown[] = [null, -1, 0, 1e308, 1e-300, 7.5, '', 'x', '__proto__', 'constructor', [], {}, [[]], [0, 0], true, false, 'e1', 'transparent', '#12', 'rgba(1,2,3,0.5)', 'data:image/png;base64,AAAA', 'data:,x'];

// Something in a file as nobody would have it.
function damaged(value: unknown, roll: Dice): unknown {
  const keys = typeof value === 'object' && value !== null ? Object.keys(value) : [];
  if (typeof value !== 'object' || value === null || !keys.length || roll(7) === 0) return pick(roll, JUNK);
  const key = pick(roll, keys);
  return Array.isArray(value) ? value.with(Number(key), damaged(value[Number(key)], roll)) : { ...value, [key]: damaged((value as Given)[key], roll) };
}

test('whatever a file says, it can be seen, and is written as it was', { timeout: 600_000 }, () => {
  const wrong: string[] = [];
  for (const seed of seeds) {
    const roll = dice(seed);
    let elements: unknown = roll(4) ? randomFile(roll)['elements'] : everything()['elements'];
    for (let i = roll(12); i >= 0; i--) elements = damaged(elements, roll);
    if (!Array.isArray(elements)) continue;
    const { files } = everything(), data = dataOf(fileOf(elements, { files: roll(3) ? files : damaged(files, roll) as Given })), drawing = readDrawing(data);
    expect([...pages(drawing, { fonts: fixedFonts() })].length, `seed ${seed}`).toBe(1);
    expect([...validate(drawing)], `seed ${seed}`).toEqual([]);
    const before = new TextDecoder().decode(data).split('\n'), after = new TextDecoder().decode(writeDrawing(drawing)).split('\n'), at = before.findIndex((line, i) => line !== after[i]);
    if (at >= 0) wrong.push(`seed ${seed}: ${before[at]} / ${after[at]}`);
  }
  expect(wrong.slice(0, 12)).toEqual([]);
});

test('changes are there when it is read again', { timeout: 600_000 }, () => {
  const wrong: string[] = [];
  for (const seed of seeds) {
    const roll = dice(seed), isRead = roll(4) > 0;
    let drawing = isRead ? readDrawing(new TextEncoder().encode(JSON.stringify(randomFile(roll)).replaceAll('"gone"', '"picture"'))) : toBoard(randomDrawing(roll));
    const names: string[] = [];
    for (let i = roll(6); i >= 0; i--) { const made = randomEdit(drawing, roll, { measure }); if (made) { names.push(made.name); drawing = applyAll(drawing, made.edit.ops); } }
    if (!drawing.pages.length) continue;
    if (seed % 4 === 0) for (const page of pages(drawing, { fonts: fixedFonts() })) expect(page.width * page.height, `seed ${seed}`).toBeGreaterThan(0);
    const about = `seed ${seed}: ${names.join(', ')}`, data = writeDrawing(drawing), { elements } = parsed(data), again = readDrawing(data);
    const all = [...faults(elements), ...(new TextDecoder().decode(writeDrawing(again)) === new TextDecoder().decode(data) ? [] : ['is another when it is written again']), ...(drawing.pages.length === 1 ? differences(looksOf(drawing), looksOf(again)) : [])];
    if (all.length) wrong.push(`${about}\n    ${all.slice(0, 6).join('\n    ')}`);
  }
  expect(wrong.slice(0, 12).join('\n')).toBe('');
});

import { expect, test } from 'vitest';
import { DamagedError } from '../error.ts';
import { Package } from '../package/opc.ts';
import { child, parseXml } from '../package/xml.ts';
import { Keeper, restore, separateKeptParts, writeKeptParts } from './kept.ts';

const CONTROLS = `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><controls><control shapeId="1" r:id="rId7"/></controls></worksheet>`;
const SHEET = '/xl/worksheets/sheet1.xml', CONTROL = '/xl/activeX/activeX1.xml', BINARY = '/xl/activeX/activeX1.bin';

function file(): Package {
  const pkg = new Package();
  pkg.set(SHEET, 'application/sheet+xml', CONTROLS);
  pkg.set(CONTROL, 'application/activeX+xml', '<ocx id="rId1"/>');
  pkg.set(BINARY, 'application/activeX', new Uint8Array([1, 2, 3]));
  pkg.relate(SHEET, 'control', CONTROL, { id: 'rId7' });
  pkg.relate(CONTROL, 'activeXControlBinary', BINARY, { id: 'rId1' });
  return pkg;
}
const read = (keeper: Keeper) => keeper.keep(child(parseXml(CONTROLS), 'x:controls')!, SHEET);
const same = (part: string) => part;

test('kept XML names the part it leads to, and that part is kept with all it leads to', () => {
  const keeper = new Keeper(file());
  expect(read(keeper)).toBe(`<x:controls><x:control shapeId="1" r:id="control|${CONTROL}"/></x:controls>`);
  expect(Object.keys(keeper.parts)).toEqual([CONTROL, BINARY]);
});

test('a control still leads to its part when its sheet is written under another name', () => {
  const keeper = new Keeper(file()), text = read(keeper), to = new Package(), sheet = '/xl/worksheets/sheet4.xml';
  to.relate(sheet, 'drawing', '/xl/drawings/drawing1.xml');
  writeKeptParts(keeper.parts, to, same);
  expect(restore(text, to, sheet, same)).toContain('r:id="rId2"');
  expect(to.relationship(sheet, 'rId2')?.target).toBe(CONTROL);
  expect(to.relationship(CONTROL, 'rId1')?.target).toBe(BINARY);
  expect(to.data(BINARY)).toEqual(new Uint8Array([1, 2, 3]));
});

test('the relationship that led to a part keeps its id where that is free', () => {
  const keeper = new Keeper(file()), from = { source: SHEET, id: 'rId7', type: 'control' };
  keeper.part(CONTROL, from);
  const free = new Package(), taken = new Package();
  writeKeptParts(keeper.parts, free, same);
  expect(free.relationship(SHEET, 'rId7')?.target).toBe(CONTROL);
  taken.relate(SHEET, 'drawing', '/xl/drawings/drawing1.xml', { id: 'rId7' });
  writeKeptParts(keeper.parts, taken, same);
  expect(taken.relationships(SHEET).map(({ id, target }) => [id, target])).toEqual([['rId7', '/xl/drawings/drawing1.xml'], ['rId2', CONTROL]]);
});

test('parts the model has a place for are not kept twice', () => {
  const keeper = new Keeper(file(), (part) => part === BINARY);
  read(keeper);
  expect(Object.keys(keeper.parts)).toEqual([CONTROL]);
});

test('a kept part can move away from the new name of its owner without losing incoming or outgoing links', () => {
  const keeper = new Keeper(file()), to = new Package(), taken = '/xl/activeX/KEPT1-activeX1.xml';
  keeper.part(CONTROL, { source: CONTROL, type: 'control', id: 'rId7' });
  const kept = separateKeptParts({ ...keeper.parts, [taken]: { type: 'application/xml', data: new Uint8Array([7]) } }, (name) => name === CONTROL || name === BINARY);
  writeKeptParts(kept.parts, to, kept.place, same);
  const moved = to.related(CONTROL, 'control')!;
  expect(moved).not.toBe(CONTROL);
  expect(kept.place(CONTROL.toUpperCase())).toBe(moved);
  expect(to.data(taken)).toEqual(new Uint8Array([7]));
  expect(to.xml(moved)?.name).toBe('ocx');
  expect(to.data(to.related(moved, 'activeXControlBinary')!)).toEqual(new Uint8Array([1, 2, 3]));
  expect(restore(read(keeper), to, SHEET, kept.place)).toContain('r:id="rId1"');
  expect(to.related(SHEET, 'control')).toBe(moved);
});

test('XML that needs a part that is gone is not written', () => {
  expect(restore(read(new Keeper(file())), new Package(), SHEET, () => undefined)).toBeUndefined();
});

test('what refers to a part that gets another name is kept with that name', () => {
  const from = file(), sheet = '/xl/worksheets/sheet7.xml';
  from.relate(BINARY, 'sheet', SHEET);
  const keeper = new Keeper(from, (part) => part === SHEET, (part) => (part === SHEET ? sheet : undefined));
  read(keeper);
  expect(keeper.parts[BINARY]?.relationships?.[0]?.target).toBe(sheet);
});

test('a preview is called what Office takes for one, or left out', () => {
  const preview = (type: string, ...data: number[]) => {
    const to = new Package();
    writeKeptParts({ '/docProps/a.jpeg': { type, data: new Uint8Array(data), from: { source: '', id: 'rId4', type: 'thumbnail' } } }, to, same);
    return [to.has('/docProps/a.jpeg') && to.type('/docProps/a.jpeg'), to.relationships('').length];
  };
  expect([preview('image/x-emf', 1), preview('image/jpg', 0xff, 0xd8, 0xff), preview('image/png', 0x89, 0x50)]).toEqual([['image/x-emf', 1], ['image/jpeg', 1], [false, 0]]);
});

test('a part that is damaged is lost, with a warning, and nothing else is', () => {
  const pkg = file(), lost: string[] = [];
  pkg.data = (name) => { if (name === BINARY) throw new DamagedError('bad'); return Package.prototype.data.call(pkg, name); };
  const keeper = new Keeper(pkg, undefined, undefined, ({ where }) => lost.push(where!));
  read(keeper);
  expect(Object.keys(keeper.parts)).toEqual([CONTROL]);
  expect(lost).toEqual([BINARY]);
});

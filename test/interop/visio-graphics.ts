// Visio 16 readings of the same five shapes after changing their width and
// cost. Two are copies of a stencil, one with its own label, and two are groups.
import assert from 'node:assert/strict';
import { applyAll } from '../../src/core/document/op.ts';
import { setCell, settled } from '../../src/visio/edit/index.ts';
import { read, write } from '../../src/visio/files.ts';
import { placeOf } from '../../src/visio/formula/parse.ts';
import type { VisioDocument } from '../../src/visio/model.ts';
import { textIn } from '../../src/visio/resolve/shape-functions.ts';
import { pageSheets } from '../../src/visio/resolve/sheets.ts';

interface Callout {
  owner: number;
  callout: string;
  x: number;
  y: number;
  text: string;
  share: number | null;
}
interface Readings { ours: { before: Callout[]; after: Callout[] } }

function check(document: VisioDocument, expected: readonly Callout[], fresh: boolean) {
  const page = pageSheets(document, document.pages[0]!, fresh);
  assert.equal(expected.length, 15);
  for (const { owner, callout, x, y, text, share } of expected) {
    const graphic = page.get(String(owner))?.shapes.find((one) => one.copied?.master.name === callout);
    const about = owner + ' ' + callout;
    assert.ok(graphic, about);
    assert.ok(Math.abs(graphic.number('PinX') - x) < 1e-6, about + ' x');
    assert.ok(Math.abs(graphic.number('PinY') - y) < 1e-6, about + ' y');
    assert.equal(textIn(graphic), text, about + ' label');
    assert.equal(graphic.value(placeOf('Value', 'User', 'PercentFilled')) ?? null, share, about + ' share');
  }
}

export async function checkGraphics(input: Uint8Array, { ours }: Readings) {
  const before = await read(input);
  let changed = before;
  const owners = new Set(ours.before.map(({ owner }) => owner));
  assert.equal(owners.size, 5);
  for (const owner of owners) {
    const position = before.pages[0]!.shapes.findIndex((shape) => shape.id === String(owner));
    assert.notEqual(position, -1);
    for (const [name, value] of [['Prop.Cost', 20], ['Width', 1.8]] as const) {
      const edit = setCell(changed, undefined, ['pages', 0, 'shapes', position], name, value);
      changed = applyAll(changed, settled(changed, edit).ops);
    }
  }
  let count = 0;
  for (const [document, expected] of [[before, ours.before], [changed, ours.after]] as const) {
    for (const doc of [document, await read(await write(document)), await read(await write(document, 'vdx'))]) {
      for (const fresh of [false, true]) { check(doc, expected, fresh); count += expected.length; }
    }
  }
  console.log({ owners: owners.size, dataGraphics: count });
}

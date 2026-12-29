import { expect, test } from 'vitest';
import { loadPresets } from '../../core/drawing/geometry/presets.ts';
import { applyAll } from '../../core/document/op.ts';
import { plainText } from '../../core/text/text.ts';
import { blankBoard } from '../board.ts';
import { blankDrawing } from '../blank.ts';
import { containersOf, frameOf, isLine, membersOf, structureOf } from '../edit/index.ts';
import { read, write } from '../files.ts';
import type { VisioDocument } from '../model.ts';
import { sizeOf } from '../resolve/pages.ts';
import { pageSheets } from '../resolve/sheets.ts';
import { insertFlowchart } from './draw.ts';
import { readMermaid } from './read.ts';

const FLOW = `flowchart TD
  start([Begin]) --> ask{Is it there?}
  ask -->|yes| use[Use it]
  ask -. no .-> make[(Make it)]
  make ==> use
  use --> ask
  make ~~~ use
  subgraph shop [The shop]
    direction LR
    use --> pay --> go
  end
  style use fill:#ffcc33`;
const PAGE = ['pages', 0], AT = [300, 300] as const;
const drawn = async (drawing: VisioDocument, text = FLOW) => { const made = insertFlowchart(drawing, PAGE, readMermaid(text), { at: AT, presets: await loadPresets() }); return { made, drawing: applyAll(drawing, made.ops) }; };
function seen(drawing: VisioDocument) {
  const [page] = drawing.pages, sheets = pageSheets(drawing, page!), size = sizeOf(drawing, page!), text = (id: string) => plainText(sheets.get(id)!.shape!.text ?? { blocks: [] });
  const shapes = sheets.shapes.filter((view) => !isLine(view)), lines = sheets.shapes.filter(isLine), box = (words: string) => frameOf(shapes.find(({ id }) => text(id) === words)!, size);
  return { page: page!, shapes, lines, text, box, sheets };
}

test('on a page it has the shapes of Office, lines that find their way, and containers', async () => {
  const { drawing, made } = await drawn(blankDrawing()), { shapes, lines, text, box, page } = seen(drawing);
  expect(lines.map(({ id }) => text(id)).filter(Boolean).sort()).toEqual(['no', 'yes']);
  expect(lines).toHaveLength(7);           // but the hidden one
  expect(page.connects).toHaveLength(14);
  const [shop] = shapes.filter((view) => structureOf(view) === 'container');
  expect(membersOf(shop!).filter((view) => !isLine(view)).map(({ id }) => text(id)).sort()).toEqual(['Use it', 'go', 'pay']);
  expect(shapes.filter((view) => containersOf(view).length)).toHaveLength(3);
  // down, but in the shop to the right
  expect(box('Begin').y).toBeLessThan(box('Is it there?').y);
  expect(box('Is it there?').y).toBeLessThan(box('Make it').y);
  expect(box('Use it').x + box('Use it').width).toBeLessThan(box('pay').x);
  expect(Math.abs(box('pay').y + box('pay').height / 2 - box('go').y - box('go').height / 2)).toBeLessThan(1);
  expect(made.ids.length).toBeGreaterThan(12);
  const again = await read(await write(drawing, 'vsdx'));
  expect(seen(again).lines).toHaveLength(7);
});

test('on a board it is what Excalidraw has, and is still that when it is read again', async () => {
  const { drawing } = await drawn(blankBoard()), { shapes, lines, box, page } = seen(drawing);
  expect(shapes).toHaveLength(8);          // the frame and its title, and six
  expect(lines).toHaveLength(7);
  expect(page.connects).toHaveLength(14);
  const frame = box(''), inside = (words: string): boolean => { const one = box(words); return one.x > frame.x && one.y > frame.y && one.x + one.width < frame.x + frame.width && one.y + one.height < frame.y + frame.height; };
  expect(['Begin', 'Is it there?', 'Use it', 'Make it', 'pay', 'go'].filter(inside)).toEqual(['Use it', 'pay', 'go']);
  const all = ['Begin', 'Is it there?', 'Use it', 'Make it', 'pay', 'go'].map(box), left = Math.min(...all.map(({ x }) => x)), right = Math.max(...all.map(({ x, width }) => x + width));
  expect(left).toBeGreaterThan(-200);
  expect(right).toBeLessThan(800);
  const file = JSON.parse(new TextDecoder().decode(await write(drawing, 'excalidraw'))) as { elements: { type: string; startBinding?: unknown; endBinding?: unknown; backgroundColor: string }[] };
  const arrows = file.elements.filter(({ type }) => type === 'arrow');
  expect(arrows).toHaveLength(7);
  expect(arrows.every(({ startBinding, endBinding }) => startBinding && endBinding)).toBe(true);
  expect(file.elements.map(({ type }) => type).filter((type) => type !== 'text' && type !== 'arrow').sort()).toEqual(['diamond', 'rectangle', 'rectangle', 'rectangle', 'rectangle', 'rectangle', 'rectangle']);
  expect(file.elements.some(({ backgroundColor }) => backgroundColor.toLowerCase() === '#ffcc33')).toBe(true);
});

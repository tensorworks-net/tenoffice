import { expect, test } from 'vitest';
import { applyAll, get } from '../../../core/document/op.ts';
import { insertDiagram, removePoints, selectPoints } from '../../../core/drawing/edit/diagram/index.ts';
import { fixedFonts } from '../../../core/fonts/fixed-fonts.ts';
import { caret, formattingOf, select, typeText } from '../../../core/text/edit/index.ts';
import { plainText, richText, type RichText } from '../../../core/text/text.ts';
import { createPresentation } from '../../create.ts';
import type { Presentation } from '../../model.ts';
import { sheetAt } from '../../resolve/index.ts';
import { inDiagrams, toPoint, toShape } from './index.ts';
import { boundsOf, caretAt, hitTest, loadPainters, moveLine, selectionRects, type SlideEnvironment } from '../index.ts';

const fonts = fixedFonts(), blank = createPresentation(), empty: Presentation = { ...blank, slides: [{ ...blank.slides[0]!, shapes: [] }] };
const DIAGRAM = ['slides', 0, 'shapes', 0], textOf = (point: number) => [...DIAGRAM, 'content', 'points', point, 'text'];
const outline = (...lines: readonly string[]) => lines.map((line, i) => ({ id: `{${i}}`, level: line.startsWith('>') ? 1 : 0, text: richText(line.replace('>', '')) }));
async function open(layout: string, ...lines: readonly string[]) {
  const presentation = applyAll(empty, insertDiagram(empty, ['slides', 0, 'shapes'], { x: 100, y: 50, width: 400, height: 300 }, { layout }, outline(...lines)).ops);
  return { presentation, sheet: sheetAt(presentation, ['slides', 0])!, environment: { fonts, ...await loadPainters(presentation) } as SlideEnvironment };
}

test('a click on a text in a diagram hits the diagram, and leads to the text of a point and back', async () => {
  const { presentation, sheet, environment } = await open('vList5', 'First', '>One', '>Two', 'Second', '>Three');
  for (const point of [0, 1, 2, 3, 4]) for (const offset of [0, 1, 3]) {
    const shown = toShape(sheet, { path: textOf(point), offset }, environment)!, caret = caretAt(sheet, shown, environment)!;
    expect(shown.path.slice(0, 5)).toEqual([...DIAGRAM, 'shapes']);
    const hit = hitTest(sheet, caret.from[0], (caret.from[1] + caret.to[1]) / 2, environment)!;
    expect([hit.path, hit.part]).toEqual([DIAGRAM, 'text']);
    expect(toPoint(sheet, hit.text!, environment)).toEqual({ path: textOf(point), offset });
  }
  expect(plainText(get(presentation, textOf(4)) as RichText)).toBe('Three');
});

test('texts of a diagram that share a shape are lines of it, and a selection is marked in it', async () => {
  const { sheet, environment } = await open('default', 'First', '>One', '>Two');
  const one = toShape(sheet, { path: textOf(1), offset: 2 }, environment)!, two = moveLine(sheet, one, 1, environment)!;
  expect(two.path).toEqual(one.path);
  expect(toPoint(sheet, two, environment)).toMatchObject({ path: textOf(2) });
  const { rects } = selectionRects(sheet, { path: one.path, from: one.offset - 1, to: one.offset }, environment)!;
  expect(rects).toHaveLength(1);
});

test('what is typed into a point is shown at once, with the caret behind it', async () => {
  const { presentation, environment } = await open('process1', 'First', 'Second');
  const typed = applyAll(presentation, typeText(presentation, caret(textOf(1), 6), '!').ops), now = sheetAt(typed, ['slides', 0])!;
  const before = caretAt(now, toShape(now, { path: textOf(1), offset: 6 }, environment)!, environment)!, after = caretAt(now, toShape(now, { path: textOf(1), offset: 7 }, environment)!, environment)!;
  expect(after.from[0]).toBeGreaterThan(before.from[0]);
});

test('the toolbar is told how large the letters are shown', async () => {
  const { presentation, environment } = await open('vList5', 'First', '>One');
  const sizes = [0, 1].map((point) => formattingOf(presentation, select(textOf(point), 0, 2), inDiagrams(environment)).character.props.size!);
  expect(sizes).toEqual([41, 65]); // each as large as its shape has room for
});

test('beside the shapes of a diagram nothing is hit, nor where it is empty', async () => {
  const { presentation, sheet, environment } = await open('process1', 'First', 'Second'), { x, y } = boundsOf(sheet, DIAGRAM)!;
  expect(hitTest(sheet, x + 200, y + 2, environment)).toMatchObject({ path: DIAGRAM, part: 'inside' }); // as in PowerPoint, its frame takes the click
  const none = applyAll(presentation, removePoints(presentation, selectPoints(DIAGRAM, 0, 1)).ops), left = sheetAt(none, ['slides', 0])!;
  expect(toShape(left, { path: textOf(1), offset: 0 }, environment)).toBeUndefined();
});

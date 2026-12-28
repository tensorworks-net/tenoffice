// For tests: every command there is on drawings, each with what it takes chosen at random, and drawings to try them on.
import { pick, type Dice } from '../../../test/dice.ts';
import { applyAll, type Edit } from '../../core/document/op.ts';
import type { Presets } from '../../core/drawing/geometry/presets.ts';
import type { Fill } from '../../core/drawing/model.ts';
import { encodePng } from '../../core/image/png.ts';
import { select, typeText } from '../../core/text/edit/index.ts';
import { textLength } from '../../core/text/text.ts';
import { createDrawing, type NewShape } from '../create.ts';
import type { VisioDocument } from '../model.ts';
import type { Measure } from '../resolve/sheets.ts';
import * as edit from './index.ts';
import { everyShape } from './refs.ts';

const WORDS = ['one', 'two words', 'a rather longer line of text that wraps', '', 'Ünïcode 😀', 'x\ny'];
const FILLS: readonly Fill[] = [{ type: 'none' }, { type: 'solid', color: { rgb: '336699', alpha: 0.5 } as never }, { type: 'pattern', preset: 'cross', foreground: { rgb: 'FF0000' }, background: { rgb: 'FFFFFF' } }, { type: 'gradient', angle: 30, stops: [{ at: 0, color: { rgb: 'FFFFFF' } }, { at: 1, color: { rgb: '003366' } }] }];
const PNG = encodePng({ width: 4, height: 2, data: new Uint8Array(32).fill(200) });

const placeIn = (roll: Dice): NewShape => ({ x: roll(600), y: roll(400), width: 5 + roll(200), height: 5 + roll(120), outline: pick(roll, ['rect', 'ellipse', 'roundRect', 'diamond', 'triangle', 'text']), ...(roll(4) === 0 && { rotation: roll(360) }), text: pick(roll, WORDS) });

export function randomDrawing(roll: Dice): VisioDocument {
  const page = () => { const shapes = Array.from({ length: 2 + roll(6) }, (_, i) => ({ ...placeIn(roll), name: `s${i}` })); return { shapes, lines: Array.from({ length: roll(4) }, () => ({ from: pick(roll, shapes).name, to: pick(roll, shapes).name, route: pick(roll, ['corners', 'straight', 'curved'] as const), text: pick(roll, WORDS) })) }; };
  const drawing = createDrawing({ pages: Array.from({ length: 1 + roll(3) }, page) }), [first] = drawing.pages;
  // The first shapes stand in a stencil as well
  return { ...drawing, masters: first!.shapes.slice(0, 2).map((shape, i) => ({ id: String(i + 2), name: `Master ${i}`, sheet: first!.sheet, shapes: [{ ...shape, name: 'M' }] })) };
}

export interface RandomEdit { readonly name: string; readonly edit: Edit<unknown> }

// A command at random with all that follows from it, or undefined where it has nothing to work on.
export function randomEdit(drawing: VisioDocument, roll: Dice, { presets, measure }: { readonly presets?: Presets; readonly measure?: Measure } = {}): RandomEdit | undefined {
  const index = roll(drawing.pages.length), page = drawing.pages[index]!, at = ['pages', index], { shapes } = page, by = (): readonly [number, number] => [roll(100) - 50, roll(100) - 50];
  const all = [...everyShape(shapes)], one = () => edit.pathTo(drawing, at, pick(roll, all).id)!;
  const some = (): edit.ShapeSelection => edit.selectShapes(...(roll(3) ? Array.from({ length: 1 + roll(3) }, () => [...at, 'shapes', roll(shapes.length)]) : [one()])), end = (): edit.EndPlace => (roll(4) ? { shape: pick(roll, all).id, ...(roll(3) === 0 && { site: '0' }) } : [roll(600), roll(400)]);
  const always: Readonly<Record<string, () => Edit<unknown>>> = {
    insertShapes: () => edit.insertShapes(drawing, at, [placeIn(roll), ...(presets ? [{ ...placeIn(roll), outline: pick(roll, ['cloud', 'can', 'flowChartDocument']) }] : [])], { ...(presets && { presets }) }),
    insertLine: () => edit.insertShapes(drawing, at, [{ from: [roll(600), roll(400)], to: [roll(600), roll(400)], look: { ends: { end: 4 } } }]),
    insertPicture: () => edit.insertPicture(drawing, at, { type: 'image/png', data: PNG }, { x: 10, y: 10, width: 90, height: 90 }),
    dropMasters: () => edit.dropMasters(drawing, at, drawing.masters.slice(0, 1 + roll(2)).map(({ id }) => ({ master: id, at: [roll(600), roll(400)] as const }))),
    addPage: () => edit.addPage(drawing, undefined, { background: roll(3) === 0 }), duplicatePage: () => edit.duplicatePage(drawing, undefined, index), deletePages: () => edit.deletePages(drawing, undefined, [index]), movePage: () => edit.movePage(drawing, undefined, index, roll(4)),
    renamePage: () => edit.renamePage(drawing, undefined, index, pick(roll, WORDS)), setPageLook: () => edit.setPageLook(drawing, undefined, index, pick(roll, [{ width: 500, height: 900 }, { scale: 50 }, { scale: 1, keep: 'bottom' }])), fitPage: () => edit.fitPage(drawing, undefined, index),
    setIsBackground: () => edit.setIsBackground(drawing, undefined, index, roll(2) === 0),
    setBackground: () => edit.setBackground(drawing, undefined, index, drawing.pages.find(({ background, id }) => background && id !== page.id && !page.background)?.id ?? null),
    addLayer: () => edit.addLayer(drawing, undefined, at, { name: pick(roll, WORDS), color: pick(roll, [null, '#ff0000']) }), setLayer: () => edit.setLayer(drawing, undefined, at, '0', { visible: roll(2) === 0 }), removeLayer: () => edit.removeLayer(drawing, undefined, at, '0'),
  };
  const withShapes: Readonly<Record<string, () => Edit<unknown> | undefined>> = shapes.length ? {
    moveShapes: () => edit.moveShapes(drawing, some(), by()), resizeShapes: () => edit.resizeShapes(drawing, some(), pick(roll, ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']), by()), rotateShapes: () => edit.rotateShapes(drawing, some(), roll(360) - 180, { each: roll(2) === 0 }),
    flipShapes: () => edit.flipShapes(drawing, some(), pick(roll, ['horizontal', 'vertical'])), placeShapes: () => edit.placeShapes(drawing, some(), pick(roll, [{ x: 20 }, { width: 80, height: 0 }, { rotation: 45 }])),
    alignShapes: () => edit.alignShapes(drawing, some(), pick(roll, ['left', 'center', 'right', 'top', 'middle', 'bottom'])), distributeShapes: () => edit.distributeShapes(drawing, some(), pick(roll, ['horizontal', 'vertical'])),
    deleteShapes: () => edit.deleteShapes(drawing, some()), duplicateShapes: () => edit.duplicateShapes(drawing, some()), groupShapes: () => edit.groupShapes(drawing, some()), ungroupShapes: () => edit.ungroupShapes(drawing, some()), reorderShapes: () => edit.reorderShapes(drawing, some(), pick(roll, ['front', 'back', 'forward', 'backward'])),
    connectShapes: () => edit.connectShapes(drawing, at, end(), end(), { route: pick(roll, ['corners', 'straight', 'curved']), text: pick(roll, WORDS) }), moveEnd: () => edit.moveEnd(drawing, one(), pick(roll, ['Begin', 'End']), end()),
    paste: () => { const clip = edit.copyShapes(drawing, some()); return clip && edit.pasteShapes(drawing, ['pages', roll(drawing.pages.length)], clip, roll(2) ? { at: [200, 200] } : {}); },
    setLook: () => edit.setLook(drawing, some(), { fill: pick(roll, FILLS), line: { width: roll(8), dash: 'dash' }, rounding: roll(9), shadow: roll(2) ? { dx: 2, dy: 3, blur: 4, color: { rgb: '000000' } } : null }), clearLook: () => edit.clearLook(drawing, some()),
    setTextLook: () => edit.setTextLook(drawing, some(), { character: { bold: true, size: 6 + roll(30), color: { rgb: 'CC0000' } }, paragraph: { align: 'end' }, body: { anchor: 'top', insetLeft: 9 } }),
    setDatum: () => edit.setDatum(drawing, some(), pick(roll, ['Cost', 'Owner']), { value: pick(roll, [5, 'Ann']) }), removeDatum: () => edit.removeDatum(drawing, some(), 'Cost'), setShapeLink: () => edit.setShapeLink(drawing, some(), pick(roll, [null, { url: 'https://example.com/' }, { page: 'Page-1' }])),
    setShapeLayers: () => edit.setShapeLayers(drawing, some(), ['0'], pick(roll, ['only', 'add', 'remove'])), lockShapes: () => edit.lockShapes(drawing, some(), [pick(roll, ['move', 'size', 'delete', 'text', 'rotate'])], roll(3) === 0),
    setCell: () => edit.setCell(drawing, undefined, one(), pick(roll, ['Width', 'Height', 'User.Mine', 'PinX']), pick(roll, [2, null, { formula: 'Height*1.5' }, { formula: `Sheet.${pick(roll, all).id}!Width` }])),
    text: () => {
      const path = one(), open = edit.openText(drawing, path);
      if (!open) return undefined;
      const now = applyAll(drawing, open.ops), length = textLength(edit.viewAt(now, path)!.text!), from = roll(length + 1), selection = select([...path, 'text'], from, from + roll(length - from + 1));
      const change = pick(roll, [() => typeText(now, selection, pick(roll, WORDS)), () => edit.formatText(now, selection, { bold: true, color: { rgb: '00AA00' } }), () => edit.formatParagraphs(now, selection, { align: 'center' }), () => edit.insertField(now, selection, pick(roll, Object.values(edit.FIELDS)))])();
      return { ops: [...open.ops, ...change.ops], selection: change.selection };
    },
  } : {};
  const commands = { ...always, ...withShapes }, name = pick(roll, Object.keys(commands)), made = commands[name]!();
  return made && { name, edit: edit.settled(drawing, made, measure) };
}

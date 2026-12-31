// For tests: every command there is on drawings, each with what it takes chosen at random, and drawings to try them on.
import { pick, type Dice } from '../../../test/dice.ts';
import { applyAll, type Edit, type Path } from '../../core/document/op.ts';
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
const FILLS: readonly Fill[] = [{ type: 'none' }, { type: 'solid', color: { theme: 'accent3' } }, { type: 'solid', color: { rgb: '336699', alpha: 0.5 } as never }, { type: 'pattern', preset: 'cross', foreground: { rgb: 'FF0000' }, background: { rgb: 'FFFFFF' } }, { type: 'gradient', angle: 30, stops: [{ at: 0, color: { rgb: 'FFFFFF' } }, { at: 1, color: { rgb: '003366' } }] }];
const PNG = encodePng({ width: 4, height: 2, data: new Uint8Array(32).fill(200) });

const placeIn = (roll: Dice): NewShape => ({ x: roll(900) - 80, y: roll(700) - 60, width: 5 + roll(200), height: 5 + roll(120), outline: pick(roll, ['rect', 'ellipse', 'roundRect', 'diamond', 'triangle', 'text']), ...(roll(4) === 0 && { rotation: roll(360) }), text: pick(roll, WORDS) });

export function randomDrawing(roll: Dice): VisioDocument {
  const page = () => { const shapes = Array.from({ length: 2 + roll(6) }, (_, i) => ({ ...placeIn(roll), name: `s${i}` })); return { shapes, lines: Array.from({ length: roll(4) }, () => ({ from: pick(roll, shapes).name, to: pick(roll, shapes).name, route: pick(roll, ['corners', 'straight', 'curved'] as const), text: pick(roll, WORDS) })) }; };
  const drawing = createDrawing({ pages: Array.from({ length: 1 + roll(3) }, page) }), [first] = drawing.pages;
  // The first shapes stand in a stencil as well. Some drawings have a theme from the start, or something with lanes on it
  let made: VisioDocument = { ...drawing, masters: first!.shapes.slice(0, 2).map((shape, i) => ({ id: String(i + 2), name: `Master ${i}`, sheet: first!.sheet, shapes: [{ ...shape, name: 'M' }] })) };
  if (roll(2)) made = applyAll(made, edit.settled(made, edit.applyTheme(made, undefined, pick(roll, edit.THEMES))).ops);
  if (roll(3) === 0) made = applyAll(made, edit.settled(made, edit.insertLanes(made, ['pages', 0], { x: 100, y: 200, width: 400, height: 200 }, { lanes: ['one', 'two'] })).ops);
  return made;
}

export interface RandomEdit { readonly name: string; readonly edit: Edit<unknown> }

// A command at random with all that follows from it, or undefined where it has nothing to work on.
export function randomEdit(drawing: VisioDocument, roll: Dice, { presets, measure }: { readonly presets?: Presets; readonly measure?: Measure } = {}): RandomEdit | undefined {
  const index = roll(drawing.pages.length), page = drawing.pages[index]!, at = ['pages', index], { shapes } = page, by = (): readonly [number, number] => [roll(100) - 50, roll(100) - 50];
  const all = [...everyShape(shapes)], one = () => edit.pathTo(drawing, at, pick(roll, all).id)!;
  const some = (): edit.ShapeSelection => edit.selectShapes(...(roll(3) ? Array.from({ length: 1 + roll(3) }, () => [...at, 'shapes', roll(shapes.length)]) : [one()])), end = (): edit.EndPlace => (roll(4) ? { shape: pick(roll, all).id, ...(roll(3) === 0 && { site: '0' }) } : [roll(600), roll(400)]);
  const lines = (): Path | undefined => { const found = all.map(({ id }) => edit.pathTo(drawing, at, id)!).filter((path) => edit.isLine(edit.viewAt(drawing, path)!)); return found.length ? pick(roll, found) : undefined; };
  const containers = (): Path | undefined => { const found = all.filter(({ id }) => edit.isContainer(edit.viewAt(drawing, edit.pathTo(drawing, at, id)!)!)); return found.length ? edit.pathTo(drawing, at, pick(roll, found).id) : undefined; };
  const always: Readonly<Record<string, () => Edit<unknown> | undefined>> = {
    insertShapes: () => edit.insertShapes(drawing, at, [placeIn(roll), ...(presets ? [{ ...placeIn(roll), outline: pick(roll, ['cloud', 'can', 'flowChartDocument']) }] : [])], { ...(presets && { presets }) }),
    insertLine: () => edit.insertShapes(drawing, at, [{ from: [roll(600), roll(400)], to: [roll(600), roll(400)], look: { ends: { end: 4 } } }]),
    insertPicture: () => edit.insertPicture(drawing, at, { type: 'image/png', data: PNG }, { x: 10, y: 10, width: 90, height: 90 }),
    dropMasters: () => edit.dropMasters(drawing, at, drawing.masters.slice(0, 1 + roll(2)).map(({ id }) => ({ master: id, at: [roll(600), roll(400)] as const }))),
    addPage: () => edit.addPage(drawing, undefined, { background: roll(3) === 0 }), duplicatePage: () => edit.duplicatePage(drawing, undefined, index), deletePages: () => edit.deletePages(drawing, undefined, [index]), movePage: () => edit.movePage(drawing, undefined, index, roll(4)),
    renamePage: () => edit.renamePage(drawing, undefined, index, pick(roll, WORDS)), setPageLook: () => edit.setPageLook(drawing, undefined, index, pick(roll, [{ width: 500, height: 900 }, { scale: 50 }, { scale: 1, keep: 'bottom' }])), fitPage: () => edit.fitPage(drawing, undefined, index),
    setIsBackground: () => edit.setIsBackground(drawing, undefined, index, roll(2) === 0),
    setBackground: () => edit.setBackground(drawing, undefined, index, drawing.pages.find(({ background, id }) => background && id !== page.id && !page.background)?.id ?? null),
    insertContainer: () => edit.insertContainer(drawing, at, { x: roll(500), y: roll(300), width: 100 + roll(200), height: 80 + roll(200) }, { list: roll(3) === 0, heading: pick(roll, ['top', 'left', 'none']), title: pick(roll, WORDS), size: pick(roll, ['fixed', 'grow', 'fit']) }),
    insertLanes: () => edit.insertLanes(drawing, at, { x: roll(200), y: roll(200), width: 400, height: 240 }, { lanes: ['one', 'two'], direction: pick(roll, ['across', 'down']), ...(roll(2) === 0 && { title: 'Lanes' }) }),
    addComment: () => edit.addComment(drawing, undefined, shapes.length && roll(3) ? one() : at, { author: pick(roll, ['Ann', 'Bob']), text: pick(roll, WORDS), date: '2026-01-02T03:04:05Z' }),
    changeComment: () => { const id = drawing.comments?.length ? pick(roll, drawing.comments).id : undefined; return id === undefined ? undefined : pick(roll, [() => edit.answerComment(drawing, undefined, id, { author: 'Ann', text: 'yes', date: '2026-01-02T03:04:06Z' }), () => edit.setComment(drawing, undefined, id, pick(roll, WORDS), '2026-01-02T03:04:07Z'), () => edit.setDone(drawing, undefined, id, roll(3) > 0), () => edit.deleteComment(drawing, undefined, id)])(); },
    applyTheme: () => edit.applyTheme(drawing, undefined, roll(5) ? pick(roll, edit.THEMES) : null, { ...(roll(2) && { page: at }), variant: roll(4), reset: roll(4) === 0 }), setVariant: () => edit.setVariant(drawing, undefined, roll(4), roll(2) ? at : undefined),
    renameMaster: () => (drawing.masters.length ? edit.renameMaster(drawing, undefined, pick(roll, drawing.masters).id, pick(roll, WORDS)) : undefined), deleteMasters: () => (drawing.masters.length > 1 ? edit.deleteMasters(drawing, undefined, [pick(roll, drawing.masters).id]) : undefined),
    growPage: () => edit.growPage(drawing, undefined, index), autoSizePage: () => edit.autoSizePage(drawing, undefined, index),
    setHeaderFooter: () => edit.setHeaderFooter(drawing, undefined, pick(roll, [{ header: { left: pick(roll, WORDS) } }, { footer: { center: '&p' }, size: 11 }, { header: { left: '' } }])),
    setPageColor: () => edit.setPageColor(drawing, undefined, index, pick(roll, ['theme', null, { rgb: 'FFEEDD' }, { theme: 'accent2', changes: [['lumMod', 0.2], ['lumOff', 0.8]] }])),
    addLayer: () => edit.addLayer(drawing, undefined, at, { name: pick(roll, WORDS), color: pick(roll, [null, '#ff0000']) }), setLayer: () => edit.setLayer(drawing, undefined, at, '0', { visible: roll(2) === 0 }), removeLayer: () => edit.removeLayer(drawing, undefined, at, '0'),
  };
  const withShapes: Readonly<Record<string, () => Edit<unknown> | undefined>> = shapes.length ? {
    moveShapes: () => edit.moveShapes(drawing, some(), by()), resizeShapes: () => edit.resizeShapes(drawing, some(), pick(roll, ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']), by()), rotateShapes: () => edit.rotateShapes(drawing, some(), roll(360) - 180, { each: roll(2) === 0 }),
    flipShapes: () => edit.flipShapes(drawing, some(), pick(roll, ['horizontal', 'vertical'])), placeShapes: () => edit.placeShapes(drawing, some(), pick(roll, [{ x: 20 }, { width: 80, height: 0 }, { rotation: 45 }])),
    alignShapes: () => edit.alignShapes(drawing, some(), pick(roll, ['left', 'center', 'right', 'top', 'middle', 'bottom'])), distributeShapes: () => edit.distributeShapes(drawing, some(), pick(roll, ['horizontal', 'vertical'])),
    deleteShapes: () => edit.deleteShapes(drawing, some()), duplicateShapes: () => edit.duplicateShapes(drawing, some()), groupShapes: () => edit.groupShapes(drawing, some()), ungroupShapes: () => edit.ungroupShapes(drawing, some()), reorderShapes: () => edit.reorderShapes(drawing, some(), pick(roll, ['front', 'back', 'forward', 'backward'])),
    connectShapes: () => edit.connectShapes(drawing, at, end(), end(), { route: pick(roll, ['corners', 'straight', 'curved']), text: pick(roll, WORDS) }), moveEnd: () => edit.moveEnd(drawing, one(), pick(roll, ['Begin', 'End']), end()),
    moveBend: () => { const path = lines(), bends = path && edit.bendsOf(drawing, path); return path && bends?.length ? edit.moveBend(drawing, path, roll(bends.length), [roll(500), roll(500)]) : undefined; }, setRoute: () => edit.setRoute(drawing, some(), pick(roll, ['corners', 'straight', 'curved'])),
    setPageJumps: () => edit.setPageJumps(drawing, undefined, index, { which: pick(roll, ['none', 'across', 'upright', 'last', 'upper', 'lower']), style: pick(roll, ['arc', 'gap', 'square', 'corner', 'threeSides', 'fourSides', 'fiveSides', 'sixSides', 'sevenSides']) }), setLineJumps: () => edit.setLineJumps(drawing, some(), pick(roll, ['page', 'never', 'always', 'other', 'neither'])),
    tidyShapes: () => edit.tidyShapes(drawing, roll(2) ? some() : edit.selectShapes(), at, { how: pick(roll, ['flow', 'flow', 'tree', 'circle', 'grid']), direction: pick(roll, ['down', 'up', 'right', 'left', 'both']) }), spaceShapes: () => edit.spaceShapes(drawing, roll(2) ? some() : edit.selectShapes(), { page: at, gap: roll(40) }), swapShapes: () => edit.swapShapes(drawing, some()),
    insertOnLine: () => { const path = lines(), shape = one(); return path && edit.insertOnLine(drawing, edit.lineUnder(drawing, shape) ? shape : [...at, 'shapes', roll(shapes.length)], path); },
    resetRoutes: () => edit.resetRoutes(drawing, some(), roll(2) ? at : undefined), reverseLines: () => { const path = lines(); return path && edit.reverseLines(drawing, edit.selectShapes(path)); },
    paste: () => { const clip = edit.copyShapes(drawing, some()); return clip && edit.pasteShapes(drawing, ['pages', roll(drawing.pages.length)], clip, roll(2) ? { at: [200, 200] } : {}); },
    makeContainer: () => edit.makeContainer(drawing, some(), { list: roll(3) === 0, title: 'C', direction: pick(roll, ['right', 'left', 'down', 'up']), size: pick(roll, ['grow', 'fit']) }), dropShapes: () => edit.dropShapes(drawing, some(), [roll(300) - 150, roll(300) - 150], roll(2) ? undefined : [roll(600), roll(400)]),
    putInto: () => { const container = containers(); return container && edit.putInto(drawing, some(), container, roll(2) ? undefined : roll(3)); }, takeOut: () => edit.takeOut(drawing, some()), disbandContainers: () => edit.disbandContainers(drawing, some()),
    setContainer: () => { const container = containers(); return container && edit.setContainer(drawing, edit.selectShapes(container), { size: pick(roll, ['fixed', 'grow', 'fit']), margin: roll(20), direction: pick(roll, ['right', 'left', 'down', 'up']), align: pick(roll, [0, 1, 2]), locked: roll(5) === 0 }); },
    fitContainers: () => { const container = containers(); return container && edit.fitContainers(drawing, edit.selectShapes(container)); }, insertItem: () => { const container = containers(); return container && edit.insertItem(drawing, container, roll(3), { title: 'new' }); },
    addCallout: () => edit.addCallout(drawing, one(), { text: pick(roll, WORDS) }), attachCallout: () => { const callout = all.find(({ name }) => name?.startsWith('Callout')); return callout && edit.attachCallout(drawing, edit.pathTo(drawing, at, callout.id)!, roll(3) ? pick(roll, all).id : undefined); },
    setQuickStyle: () => edit.setQuickStyle(drawing, some(), { color: pick(roll, [0, 1, 2, 5, 7, 100, 103]), format: pick(roll, [1, 2, 3, 4, 5, 6, 100, 103]) }),
    applyLook: () => edit.applyLook(drawing, some(), edit.copyLook(edit.viewAt(drawing, one())!)), mergeShapes: () => edit.mergeShapes(drawing, roll(2) ? some() : edit.selectShapes(...shapes.map((_, i) => [...at, 'shapes', i])), pick(roll, ['union', 'combine', 'fragment', 'intersect', 'subtract', 'join'])), makeMaster: () => edit.makeMaster(drawing, some(), { name: pick(roll, WORDS) }),
    replaceShapes: () => edit.replaceShapes(drawing, some(), roll(2) && drawing.masters.length ? { master: pick(roll, drawing.masters).id } : { outline: pick(roll, ['ellipse', 'diamond', 'roundRect']) }),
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

// What has to follow when something on a slide has changed, whatever command it was. `settled` adds it to the command's
// operations: text that is to shrink is fitted anew, shapes that grow with their text do, animations go on with the
// paragraphs, series and points they were for, and go with the shapes that go, whose connectors let go of them. Text is
// fitted only with a `fitting`, which slides/layout makes of the environment that slides are painted in.
import { Draft, drawingAt, everyDrawing, letGo, settle as settleAround } from '../../core/drawing/edit/index.ts';
import type { Drawing, Shape, TextBody } from '../../core/drawing/model.ts';
import type { Edit, Path, TextOp } from '../../core/document/op.ts';
import { entryOf } from '../../core/entries.ts';
import { equal } from '../../core/equal.ts';
import type { RichText } from '../../core/text/text.ts';
import type { Layout, Master, Presentation } from '../model.ts';
import type { Fitting } from '../layout/index.ts';
import { bodyOf } from '../resolve/index.ts';
import { followParagraphs, followParts } from './follow.ts';
import { forgetShapes, idsIn } from './timing-check.ts';
import { onSlides, sheetAt } from './context.ts';

export function settled<S>(document: Presentation, { ops, selection }: Edit<S>, fitting?: Fitting): Edit<S> {
  if (!ops.length) return { ops, selection };
  const draft = new Draft(document);
  for (const op of ops) {
    const text = 'delta' in op ? draft.get<RichText>(op.path) : undefined;
    draft.add(op);
    if (text) followParagraphs(draft, op as TextOp, text);
  }
  for (const [path, before] of sheetsChanged(document, draft.document)) {
    const { shapes } = draft.get<{ readonly shapes: readonly Drawing[] }>(path)!;
    if (shapes === before) continue;
    const ids = idsIn(shapes), gone = [...idsIn(before)].filter((id) => !ids.has(id));
    if (gone.length) {
      forgetShapes(draft, path, new Set(gone));
      letGo(draft, [...path, 'shapes'], new Set(gone), onSlides(draft.document));
    }
    followParts(draft, path, before, document, fitting);
    if (fitting) fitAll(draft, path, before, fitting);
  }
  return { ops: draft.ops, selection };
}

// Slides, layouts and masters whose shapes are not what they were, with what they were. New ones had none.
function* sheetsChanged(before: Presentation, after: Presentation): Generator<readonly [Path, readonly Drawing[]]> {
  if (before.slides !== after.slides) {
    const old = new Map(before.slides.map((slide) => [slide.id, slide]));
    for (const [i, slide] of after.slides.entries()) if (old.get(slide.id) !== slide) yield [['slides', i], old.get(slide.id)?.shapes ?? []];
  }
  for (const list of ['layouts', 'masters'] as const) {
    const old: Readonly<Record<string, Layout | Master>> = before[list];
    if (old !== after[list]) for (const [id, sheet] of Object.entries(after[list])) if (entryOf(old, id) !== sheet) yield [[list, id], entryOf(old, id)?.shapes ?? []];
  }
}

// ---- fitting text ----

// The shapes below a list, with where they are.
function* shapesIn(drawings: readonly Drawing[], path: Path): Generator<{ readonly path: Path; readonly shape: Shape }> {
  for (const [i, drawing] of drawings.entries()) {
    if (drawing.type === 'shape') yield { path: [...path, i], shape: drawing };
    else if (drawing.type === 'group') yield* shapesIn(drawing.children, [...path, i, 'children']);
  }
}

function fitAll(draft: Draft<Presentation>, sheet: Path, before: readonly Drawing[], fitting: Fitting): void {
  const old = new Map(Array.from(everyDrawing(before), (drawing) => [drawing.id, drawing])), grown: Path[] = [];
  for (const { path, shape } of [...shapesIn(draft.get<readonly Drawing[]>([...sheet, 'shapes'])!, [...sheet, 'shapes'])]) {
    if (shape.text && needsFitting(old.get(shape.id), shape) && fit(draft, path, fitting)) grown.push(path);
  }
  if (grown.length) settleAround(draft, grown, onSlides(draft.document, fitting.presets));
}

// Only what the size of a text depends on counts: not that a shape was moved or painted.
function needsFitting(old: Drawing | undefined, now: Shape): boolean {
  if (old === now) return false;
  if (old?.type !== 'shape') return true;
  const without = ({ fit: _, ...body }: TextBody): TextBody => body;
  return old.text !== now.text || old.listStyle !== now.listStyle || old.frame?.width !== now.frame?.width || old.frame?.height !== now.frame?.height || !equal(old.geometry, now.geometry)
    || !equal(without(old.body ?? {}), without(now.body ?? {})) || old.body?.fit?.type !== now.body?.fit?.type || !equal(old.placeholder, now.placeholder);
}

// Fits a shape's text into it, or the shape around its text, as its `fit` says. True if the shape has another size now.
export function fit(draft: Draft<Presentation>, path: Path, fitting: Fitting): boolean {
  const shape = drawingAt(draft.document, path), sheet = sheetAt(draft.document, path);
  if (shape?.type !== 'shape' || !sheet) return false;
  const how = bodyOf(shape, sheet).fit;
  if (how?.type === 'text') {
    const { scale, spacing } = fitting.text(shape, sheet), wanted = { type: 'text' as const, ...(scale < 1 && { scale }), ...(spacing < 1 && { spacing }) };
    if (!equal(how, wanted)) draft.set([...path, 'body', 'fit'], wanted);
    return false;
  }
  if (how?.type !== 'shape' || !shape.frame) return false;
  const { x, y, width, height } = fitting.shape(shape, sheet), near = (a: number, b: number): boolean => Math.abs(a - b) < 0.05;
  if (near(width, shape.frame.width) && near(height, shape.frame.height)) return false;
  draft.patch([...path, 'frame'], { x, y, width, height });
  return true;
}

// All text on the slides fitted anew: after another theme, another size.
export function fitEverything<S>(document: Presentation, selection: S, fitting: Fitting): Edit<S> {
  const draft = new Draft(document);
  for (const [i, { shapes }] of document.slides.entries()) {
    for (const { path, shape } of shapesIn(shapes, ['slides', i, 'shapes'])) if (shape.text) fit(draft, path, fitting);
  }
  return { ops: draft.ops, selection };
}

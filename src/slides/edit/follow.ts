// Animations go on with what they were for when that changes: paragraphs, the series of a chart, the points of SmartArt.
import type { Draft } from '../../core/drawing/edit/index.ts';
import type { DiagramFrame, Drawing } from '../../core/drawing/model.ts';
import type { Path, TextOp } from '../../core/document/op.ts';
import { equal } from '../../core/equal.ts';
import { mapOffset } from '../../core/text/delta.ts';
import { blockStarts, isParagraph, locate, type RichText } from '../../core/text/text.ts';
import { pointOfBox } from '../animate/diagram.ts';
import type { Fitting } from '../layout/index.ts';
import type { Presentation, TimeNode, TimeTarget, Timing } from '../model.ts';
import { animationsOf, inPieces, removeAnimations, retargeted, shapesFor } from './animations.ts';
import { ownerOf } from './context.ts';
import { countOfCategories, piecesIn, piecesOf, targetsOfPoints } from './pieces.ts';
import { dropBuilds, effectsIn, rewrite, sequencesIn, targetOf } from './timing.ts';

// ---- paragraphs ----

// An animation is for paragraphs by their number, which changes when others come and go before them. One whose paragraphs
// have all been deleted goes.
export function followParagraphs(draft: Draft<Presentation>, { path, delta }: TextOp, before: RichText): void {
  if (path[2] !== 'shapes') return; // notes are not animated
  const owner = ownerOf(draft.document, path), sheet = path.slice(0, 2), timing = draft.get<Timing>([...sheet, 'timing']);
  if (!timing?.root || !owner || owner.drawing.type === 'diagram' || !targets(timing.root, owner.drawing.id)) return;
  const starts = blockStarts(before), after = draft.get<RichText>(path)!;
  const now = (index: number, end: boolean): number => {
    const at = Math.min(index, before.blocks.length - 1), offset = end ? starts[at + 1]! - 1 : starts[at]!;
    return locate(after, mapOffset(delta, offset, end ? -1 : 1)!).index;
  };
  const isGone = (first: number, last: number): boolean => {
    const from = starts[Math.min(first, before.blocks.length - 1)]!, to = starts[Math.min(last, before.blocks.length - 1) + 1]!;
    return to > from && mapOffset(delta, from, 1) === mapOffset(delta, to, -1);
  };
  const change = (range: readonly [number, number]): readonly [number, number] | undefined => {
    if (range[0] >= before.blocks.length || isGone(...range)) return undefined;
    const first = now(range[0], false), last = Math.max(first, now(range[1], true));
    return isParagraph(after.blocks[first]) ? [first, last] : undefined;
  };
  const gone = animationsOf(draft.document, sheet).filter(({ shape, paragraphs }) => shape === owner.drawing.id && paragraphs && !change(paragraphs));
  if (gone.length) draft.add(...removeAnimations(draft.document, { animations: gone.map((animation) => ({ path: animation.path })) }).ops);
  const root = draft.get<TimeNode>([...sheet, 'timing', 'root']);
  if (root) draft.turn([...sheet, 'timing', 'root'], renumbered(root, owner.drawing.id, change));
}

const targets = (node: TimeNode, shape: string): boolean => (node.target?.shape === shape && node.target.paragraphs !== undefined) || (node.children ?? []).some((child) => targets(child, shape));

function renumbered(node: TimeNode, shape: string, change: (range: readonly [number, number]) => readonly [number, number] | undefined): TimeNode {
  const { target, children } = node, range = target?.shape === shape && target.paragraphs ? change(target.paragraphs) : undefined;
  return { ...node, ...(range && { target: { ...target, paragraphs: range } }), ...(children && { children: children.map((child) => renumbered(child, shape, change)) }) };
}

// ---- charts and SmartArt ----

// What there is of a drawing to be animated by itself, for telling whether that has changed.
function partsOf(drawing: Drawing): string {
  if (drawing.type === 'chart') return `${drawing.chart.series.length} ${countOfCategories(drawing.chart)}`;
  return drawing.type === 'diagram' ? `${drawing.parts.layout} ${(drawing.content?.points ?? []).map(({ id, level }) => `${id} ${level}`).join()}` : '';
}

// Which piece something is for. The boxes of a point are one piece, whichever of them the layout has made.
type KeyOf = (target: TimeTarget | undefined) => string;
const keysFor = (drawing: Drawing, presentation: Presentation): KeyOf => (target) => {
  const { part } = target ?? {};
  if (!part || 'shape' in part) return '';
  return 'diagram' in part ? (drawing.type === 'diagram' ? pointOfBox(drawing, presentation, part.diagram) : part.diagram) : `${part.series} ${part.category}`;
};

// Those that come piece by piece have got other pieces. New ones come as the others do, in their turn.
export function followParts(draft: Draft<Presentation>, sheet: Path, before: readonly Drawing[], old: Presentation, fitting: Fitting | undefined): void {
  const at = [...sheet, 'timing'], list = [...sheet, 'shapes'], builds = draft.get<Timing>(at)?.builds ?? [];
  for (const build of builds) {
    if (build.type === 'text') continue; // see above
    const { shape, group } = build, pieces = piecesIn(build), isIt = ({ id }: Drawing): boolean => id === shape, was = pieces && before.find(isIt), now = was && draft.get<readonly Drawing[]>(list)!.find(isIt);
    if (!was || !now || was === now || partsOf(was) === partsOf(now)) continue;
    const drawn = shapesFor(draft.document, list, now, fitting);
    const steps = piecesOf(old, was, pieces, shapesFor(old, list, was, fitting))?.steps ?? [], next = piecesOf(draft.document, now, pieces, drawn)?.steps ?? [];
    const keyOf = keysFor(was, old), keysOf = (targets: readonly (TimeTarget | undefined)[]): Set<string> => new Set(targets.map(keyOf));
    const had = keysOf(steps.flat()), has = keysOf(next.flat()), started = keysOf(steps.map(([first]) => first)), starts = keysOf(next.map(([first]) => first)), boxes = next.flat();
    // Arrows that nobody knows of go with the point that they were for.
    if (now.type === 'diagram' && !drawn) for (const { point, targets } of targetsOfPoints(old, was as DiagramFrame)) if (has.has(point)) for (const target of targets) has.add(keyOf(target));
    for (const { path, node } of sequencesIn(draft.get<Timing>(at), at)) {
      const effects = effectsIn(node, path).map((effect) => effect.node), own = effects.filter((effect) => effect.group === group && targetOf(effect)?.shape === shape), [model] = own;
      if (!model) continue;
      const all = effects.filter((effect) => { const key = keyOf(targetOf(effect)); return !own.includes(effect) || has.has(key) || !had.has(key); });
      const there = Map.groupBy(all.filter((effect) => own.includes(effect)), (effect) => keyOf(targetOf(effect))), used = new Set<TimeNode>();
      let last = effects.indexOf(model) - 1;
      for (const made of inPieces(draft.document, now, model, pieces, drawn).effects) {
        const target = targetOf(made)!, key = keyOf(target), same = there.get(key) ?? [];
        // Its own, or that of a box which the layout does not make any more.
        const known = same.find((effect) => equal(targetOf(effect), target)) ?? same.find((effect) => !used.has(effect) && !boxes.some((box) => equal(box, targetOf(effect))));
        if (known) {
          used.add(known);
          last = all.indexOf(known);
          const aimed = equal(targetOf(known), target) ? known : retargeted(known, target);
          all[last] = started.has(key) === starts.has(key) ? aimed : { ...aimed, nodeType: made.nodeType! };
        } else if (same.length || !had.has(key)) all.splice(++last, 0, made);
      }
      rewrite(draft, path, all);
    }
  }
  if (builds.length) dropBuilds(draft, at);
}

// What has to follow in a slide's animations when its shapes go, and what does not go together in them after several people
// changed them at once.
import { everyDrawing, slotOf, type Draft } from '../../core/drawing/edit/index.ts';
import type { Drawing } from '../../core/drawing/model.ts';
import type { Path } from '../../core/document/op.ts';
import type { Build, Presentation, TimeCondition, TimeNode, TimeTarget, Timing } from '../model.ts';
import { dropBuilds, effectsIn, isSequence, rewrite, sequencesIn } from './timing.ts';

// Whatever is said about these shapes in a slide's animations and comments goes, too.
export function forgetShapes(draft: Draft<Presentation>, sheet: Path, gone: ReadonlySet<string>): void {
  const at = [...sheet, 'timing'], timing = draft.get<Timing>(at);
  if (timing?.root) {
    const about = ({ target }: { readonly target?: TimeTarget }): boolean => target?.shape !== undefined && gone.has(target.shape);
    const isGone = (node: TimeNode): boolean => about(node) || [...node.start ?? [], ...node.next ?? []].some(about);
    const without = (node: TimeNode): TimeNode | undefined => {
      if (isGone(node)) return undefined;
      if (!node.children) return node;
      const children = node.children.flatMap((child) => without(child) ?? []);
      return !children.length && node.children.length ? undefined : children.length === node.children.length && children.every((child, i) => child === node.children![i]) ? node : { ...node, children };
    };
    for (const { path, node } of sequencesIn(timing, at).reverse()) {
      const effects = effectsIn(node, path).map((effect) => effect.node), kept = isGone(node) ? [] : effects.flatMap((effect) => without(effect) ?? []);
      if (kept.length !== effects.length || kept.some((effect, i) => effect !== effects[i])) rewrite(draft, path, kept);
    }
    // Sounds and videos stand beside the sequences.
    const root = draft.get<TimeNode>([...at, 'root']), rest = root && without(root);
    if (root && !rest) draft.set(at, undefined);
    else if (rest && rest !== root) draft.turn([...at, 'root'], rest);
    dropBuilds(draft, at);
  }
  for (const [i, comment] of (draft.get<Presentation['slides'][number]['comments']>([...sheet, 'comments']) ?? []).entries()) {
    if (comment.shape !== undefined && gone.has(comment.shape)) draft.patch([...sheet, 'comments', i], { shape: undefined, characters: undefined });
  }
}

export const idsIn = (drawings: readonly Drawing[]): Set<string> => new Set(Array.from(everyDrawing(drawings), ({ id }) => id));
export const sheetOfDrawing = (path: Path): Path | undefined => (slotOf(path) ? path.slice(0, path[0] === 'slides' && path[2] === 'notes' ? 3 : path[0] === 'notesMaster' || path[0] === 'handoutMaster' ? 1 : 2) : undefined);

// ---- when others have been at it too ----

const isMain = ({ nodeType }: TimeNode): boolean => nodeType === 'mainSeq';

// What does not go together in the animations of a sheet with these shapes.
export function* faultsOfTiming({ root, builds = [] }: Timing, ids: ReadonlySet<string>): Generator<string> {
  for (const id of namedIn(root, builds)) if (!ids.has(id)) yield `an animation is for the shape ${id}, which is not there`;
  const children = root?.children ?? [];
  if (children.filter(isMain).length > 1) yield 'there are two main sequences of animations';
  for (const sequence of children.filter(isSequence)) {
    if (!sequence.children?.length || sequence.children.some((click) => !click.children?.length || click.children.some((together) => !together.children?.length))) yield 'a click plays nothing';
  }
}

function namedIn(root: TimeNode | undefined, builds: readonly Build[]): Set<string> {
  const found = new Set(builds.map(({ shape }) => shape));
  const add = ({ target }: { readonly target?: TimeTarget }): void => { if (target?.shape !== undefined) found.add(target.shape); };
  const look = (node: TimeNode): void => {
    for (const one of [node, ...node.start ?? [], ...node.end ?? [], ...node.next ?? [], ...node.previous ?? []]) add(one);
    for (const inner of [...node.children ?? [], ...node.followers ?? []]) look(inner);
  };
  if (root) look(root);
  return found;
}

export function repairTiming(draft: Draft<Presentation>, sheet: Path, ids: ReadonlySet<string>): void {
  const at = [...sheet, 'timing'], timing = draft.get<Timing>(at);
  if (!timing || faultsOfTiming(timing, ids).next().done) return;
  forgetShapes(draft, sheet, new Set([...namedIn(timing.root, timing.builds ?? [])].filter((id) => !ids.has(id))));
  const main = sequencesIn(draft.get<Timing>(at), at).filter(({ node }) => isMain(node)), [first, ...more] = main;
  if (first && more.length) {
    const all = main.flatMap(({ node, path }) => effectsIn(node, path).map((effect) => effect.node));
    for (const { path } of more.reverse()) draft.remove(path.slice(0, -1), path.at(-1) as number);
    rewrite(draft, first.path, all);
  }
  for (const { path, node } of sequencesIn(draft.get<Timing>(at), at).reverse()) {
    if (!faultsOfTiming({ root: { type: 'parallel', children: [node] } }, namedIn(node, [])).next().done) rewrite(draft, path, effectsIn(node, path).map((effect) => effect.node));
  }
  dropBuilds(draft, at);
}

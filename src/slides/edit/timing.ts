// The tree of a slide's animations, and the list that people see in it: a sequence of clicks, in them what plays at once, in that
// the effects. It is taken apart into the list, and the list is put together again; what comes out the same is not touched.
import { Draft, newNumber } from '../../core/drawing/edit/index.ts';
import type { Path } from '../../core/document/op.ts';
import type { Drawing } from '../../core/drawing/model.ts';
import { isParagraph, plainText } from '../../core/text/text.ts';
import type { Build, Presentation, TimeCondition, TimeNode, TimeTarget, Timing } from '../model.ts';

export type Trigger = 'click' | 'with' | 'after';

export const NODE_TYPES: Readonly<Record<Trigger, string>> = { click: 'clickEffect', with: 'withEffect', after: 'afterEffect' };
export const triggerOf = ({ nodeType = '' }: TimeNode): Trigger => (/^after/.test(nodeType) ? 'after' : /^with/.test(nodeType) ? 'with' : 'click');
export const isSequence = ({ nodeType, type }: TimeNode): boolean => type === 'sequence' && (nodeType === 'mainSeq' || nodeType === 'interactiveSeq');
export const newTimeId = (): string => newNumber(1000);

// The effects of a sequence are its grandchildren's children: clicks, in them what plays at once, in that the effects.
export function effectsIn(sequence: TimeNode, path: Path): { readonly path: Path; readonly node: TimeNode }[] {
  return (sequence.children ?? []).flatMap((click, i) => (click.children ?? []).flatMap((together, j) => (together.children ?? []).map((node, k) =>
    ({ path: [...path, 'children', i, 'children', j, 'children', k], node }))));
}

export const targetOf = (node: TimeNode): TimeTarget | undefined => {
  if (node.target) return node.target;
  for (const child of node.children ?? []) { const found = targetOf(child); if (found) return found; }
  return undefined;
};
export const delayOf = ({ start }: TimeNode): number => { const delay = start?.[0]?.delay; return typeof delay === 'number' ? delay : 0; };
// Once, and for one letter if they take their turns.
export const once = (node: TimeNode): number => (typeof node.duration === 'number' ? node.duration : Math.max(0, ...(node.children ?? []).map((child) => delayOf(child) + lengthOf(child))));
// How long something plays, without its delay; `shapes` are those of the slide, for text that comes in pieces.
export function lengthOf(node: TimeNode, shapes: readonly Drawing[] = []): number {
  const { iterate, autoReverse, repeat, speed } = node, simple = once(node), turns = iterate ? Math.max(0, countOf(node, shapes) - 1) * (typeof iterate.delay === 'number' ? iterate.delay : iterate.delay.share * simple) : 0;
  return (simple * (autoReverse ? 2 : 1) * (typeof repeat === 'number' ? Math.max(repeat, 0) : 1)) / Math.abs(speed || 1) + turns;
}
const LETTERS = new Intl.Segmenter();
function countOf(node: TimeNode, shapes: readonly Drawing[]): number {
  const target = targetOf(node), [first, last] = target?.paragraphs ?? [0, Infinity], shape = target?.shape === undefined ? undefined : shapes.find(({ id }) => id === target.shape);
  if (shape?.type !== 'shape' || !shape.text || node.iterate!.by === 'element') return 1;
  const words = shape.text.blocks.slice(first, last + 1).flatMap((block) => (isParagraph(block) ? plainText({ ...shape.text!, blocks: [block] }).match(/\S+/g) ?? [] : []));
  return node.iterate!.by === 'word' ? words.length : words.reduce((sum, word) => sum + [...LETTERS.segment(word)].length, 0);
}

export const sequencesIn = (timing: Timing | undefined, path: Path): { readonly path: Path; readonly node: TimeNode }[] =>
  (timing?.root?.children ?? []).flatMap((node, i) => (isSequence(node) ? { path: [...path, 'root', 'children', i], node } : []));

// The sequence with these effects in it. Clicks and groups that are the same as before stay the same objects.
function sequenceOf(old: TimeNode, effects: readonly TimeNode[], shapes: readonly Drawing[]): TimeNode {
  type Together = { readonly delay: number; readonly effects: TimeNode[] };
  const clicks: { readonly started: boolean; readonly parts: Together[] }[] = [];
  for (const node of effects) {
    const trigger = triggerOf(node), click = clicks.at(-1), last = click?.parts.at(-1);
    if (!click || !last || trigger === 'click') clicks.push({ started: trigger === 'click', parts: [{ delay: 0, effects: [node] }] });
    else if (trigger === 'with') last.effects.push(node);
    else click.parts.push({ delay: last.delay + Math.max(0, ...last.effects.map((effect) => delayOf(effect) + lengthOf(effect, shapes))), effects: [node] });
  }
  // A container is known by the first of its effects that was in one already.
  const homes = new Map<string | undefined, { readonly click: TimeNode; readonly together: TimeNode }>();
  for (const click of old.children ?? []) for (const together of click.children ?? []) for (const { id } of together.children ?? []) homes.set(id, { click, together });
  const used = new Set<TimeNode>();
  const container = (kind: 'click' | 'together', members: readonly TimeNode[]): TimeNode => {
    const known = members.map(({ id }) => (id === undefined ? undefined : homes.get(id)?.[kind])).find((node) => node && !used.has(node));
    if (known) used.add(known);
    return known ?? { type: 'parallel', id: newTimeId(), fill: 'hold' };
  };
  const children = clicks.map(({ started, parts }): TimeNode => {
    const waits: TimeCondition[] = [{ delay: 'indefinite' }, ...(started ? [] : [{ event: 'onBegin', delay: 0, ...(old.id !== undefined && { node: old.id }) }])];
    const click = container('click', parts.flatMap((part) => part.effects));
    return { ...click, start: waits, children: parts.map((part) => ({ ...container('together', part.effects), start: [{ delay: Math.round(part.delay * 1000) / 1000 }], children: part.effects })) };
  });
  return { ...old, children };
}

const emptySequence = (clicked?: string): TimeNode => {
  if (clicked === undefined) {
    return { type: 'sequence', id: newTimeId(), nodeType: 'mainSeq', duration: 'indefinite', concurrent: true, previous: [{ event: 'onPrev', delay: 0, target: { slide: true } }], next: [{ event: 'onNext', delay: 0, target: { slide: true } }] };
  }
  const click: TimeCondition = { event: 'onClick', delay: 0, target: { shape: clicked } };
  return { type: 'sequence', id: newTimeId(), nodeType: 'interactiveSeq', restart: 'whenNotActive', fill: 'hold', concurrent: true, start: [click], endSync: { event: 'end', delay: 0, children: 'all' }, next: [click] };
};

// Writes the effects of a sequence anew. A sequence that is left empty goes, and with the last of them all the timing.
export function rewrite(draft: Draft<Presentation>, path: Path, effects: readonly TimeNode[]): void {
  const sequence = draft.get<TimeNode>(path)!, timing = path.slice(0, 3), siblings = path.slice(0, -1);
  if (effects.length) return draft.turn(path, sequenceOf(sequence, effects, draft.get<readonly Drawing[]>([...path.slice(0, 2), 'shapes']) ?? []));
  if (draft.get<readonly TimeNode[]>(siblings)!.length === 1) draft.set(timing, undefined);
  else draft.remove(siblings, path.at(-1) as number);
}

// Puts effects at the end of a sequence: that of the slide, or that which a click on a shape plays.
export function append(draft: Draft<Presentation>, at: Path, effects: readonly TimeNode[], builds: readonly Build[], clicked?: string): void {
  if (!draft.get<Timing>(at)?.root) draft.patch(at, { root: rootWith({ ...emptySequence(clicked), children: [] }) });
  const wanted = (node: TimeNode): boolean => (clicked === undefined ? node.nodeType === 'mainSeq' : node.nodeType === 'interactiveSeq' && node.start?.[0]?.target?.shape === clicked);
  const parts = [...at, 'root', 'children'];
  if (!draft.get<readonly TimeNode[]>(parts)?.some(wanted)) {
    const there = draft.get<readonly TimeNode[]>(parts);
    if (there) draft.insert(parts, clicked === undefined ? 0 : there.length, [emptySequence(clicked)]);
    else draft.set(parts, [emptySequence(clicked)]);
  }
  const index = draft.get<readonly TimeNode[]>(parts)!.findIndex(wanted), sequence = [...parts, index];
  rewrite(draft, sequence, [...effectsIn(draft.get<TimeNode>(sequence)!, sequence).map(({ node }) => node), ...effects]);
  const old = draft.get<readonly Build[]>([...at, 'builds']);
  if (old) draft.insert([...at, 'builds'], old.length, builds);
  else if (builds.length) draft.set([...at, 'builds'], builds);
}

export const rootWith = (child: TimeNode): TimeNode => ({ type: 'parallel', id: newTimeId(), nodeType: 'tmRoot', duration: 'indefinite', restart: 'never', children: [child] });

// Videos and sounds have a part of their own beside the sequences, which waits for whatever plays them.
export function addPlayer(draft: Draft<Presentation>, sheet: Path, player: TimeNode): void {
  const root = [...sheet, 'timing', 'root'], children = draft.get<readonly TimeNode[]>([...root, 'children']);
  if (children) draft.insert([...root, 'children'], children.length, [player]);
  else draft.set(root, rootWith(player));
}
export const playerFor = (shape: string, kind: 'video' | 'audio'): TimeNode =>
  ({ type: kind, id: newTimeId(), fill: 'hold', start: [{ delay: 'indefinite' }], target: { shape }, media: { volume: 0.8 } });

export const nextGroup = (timing: Timing | undefined, shape: string): number => Math.max(-1, ...(timing?.builds ?? []).filter((build) => build.shape === shape).map(({ group }) => group)) + 1;

// Builds that no effect belongs to any more.
export function dropBuilds(draft: Draft<Presentation>, at: Path): void {
  const timing = draft.get<Timing>(at), used = new Set<string>();
  if (!timing?.builds) return;
  const look = (node: TimeNode): void => {
    if (node.group !== undefined) used.add(`${targetOf(node)?.shape} ${node.group}`);
    node.children?.forEach(look);
  };
  if (timing.root) look(timing.root);
  const kept = timing.builds.filter(({ shape, group }) => used.has(`${shape} ${group}`));
  if (kept.length) draft.become([...at, 'builds'], kept);
  else draft.set([...at, 'builds'], undefined);
}

// With names of its own for its parts, so that what waits for one of them waits for that in the copy.
export function copyOfNode(node: TimeNode, shapes: ReadonlyMap<string, string> = new Map(), group?: number): TimeNode {
  const names = new Map<string, string>();
  const name = ({ id, children }: TimeNode): void => { if (id !== undefined) names.set(id, newTimeId()); children?.forEach(name); };
  name(node);
  const target = (of: TimeTarget): TimeTarget => ({ ...of, ...(of.shape !== undefined && { shape: shapes.get(of.shape) ?? of.shape }) });
  const waits = (all: readonly TimeCondition[]): TimeCondition[] => all.map((one) => ({ ...one, ...(one.target && { target: target(one.target) }), ...(one.node !== undefined && { node: names.get(one.node) ?? one.node }) }));
  const copy = (of: TimeNode): TimeNode => ({
    ...of, ...(of.id !== undefined && { id: names.get(of.id)! }), ...(of.target && { target: target(of.target) }), ...(of.start && { start: waits(of.start) }), ...(of.end && { end: waits(of.end) }),
    ...(of.children && { children: of.children.map(copy) }), ...(of.followers && { followers: of.followers.map(copy) }),
  });
  return { ...copy(node), ...(group !== undefined && { group }) };
}

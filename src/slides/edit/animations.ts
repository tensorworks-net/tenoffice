// Animations as people think of them: a list, in which each plays at a click, with the one before it, or after that. In a
// presentation they are a tree of parts that play together or one after another. It is taken apart into the list, and the
// list is put together again; what comes out the same is not touched.
import { Draft, drawingAt, everyDrawing, newNumber, slotOf, type DrawingSelection, type Place } from '../../core/drawing/edit/index.ts';
import type { Drawing } from '../../core/drawing/model.ts';
import type { Edit, Path } from '../../core/document/op.ts';
import { isParagraph } from '../../core/text/text.ts';
import type { Build, Presentation, TimeCondition, TimeNode, TimeTarget, Timing } from '../model.ts';
import { effectOf, makeEffect, type EffectClass, type EffectOptions } from './effects.ts';

export type Trigger = 'click' | 'with' | 'after';
export interface AnimationSelection {
  readonly animations: readonly Place[];   // paths of the effects in a slide's timing
}

export interface Animation {
  readonly path: Path;
  readonly node: TimeNode;
  readonly trigger: Trigger;
  readonly delay: number;
  readonly duration: number;
  readonly shape?: string;
  readonly paragraphs?: readonly [first: number, last: number];
  readonly clicked?: string;               // the shape whose click plays it, if not a click anywhere
  readonly effectClass?: EffectClass;
  readonly name?: string;                  // in `EFFECTS`, if it is one of those
  readonly direction?: string;
}

// ---- the tree ----

const NODE_TYPES: Readonly<Record<Trigger, string>> = { click: 'clickEffect', with: 'withEffect', after: 'afterEffect' };
const triggerOf = ({ nodeType = '' }: TimeNode): Trigger => (/^after/.test(nodeType) ? 'after' : /^with/.test(nodeType) ? 'with' : 'click');
const isSequence = ({ nodeType, type }: TimeNode): boolean => type === 'sequence' && (nodeType === 'mainSeq' || nodeType === 'interactiveSeq');
const newTimeId = (): string => newNumber(1000);

// The effects of a sequence are its grandchildren's children: clicks, in them what plays at once, in that the effects.
function effectsIn(sequence: TimeNode, path: Path): { readonly path: Path; readonly node: TimeNode }[] {
  return (sequence.children ?? []).flatMap((click, i) => (click.children ?? []).flatMap((together, j) => (together.children ?? []).map((node, k) =>
    ({ path: [...path, 'children', i, 'children', j, 'children', k], node }))));
}

export const targetOf = (node: TimeNode): TimeTarget | undefined => {
  if (node.target) return node.target;
  for (const child of node.children ?? []) { const found = targetOf(child); if (found) return found; }
  return undefined;
};
const delayOf = ({ start }: TimeNode): number => { const delay = start?.[0]?.delay; return typeof delay === 'number' ? delay : 0; };
const once = (node: TimeNode): number => (typeof node.duration === 'number' ? node.duration : Math.max(0, ...(node.children ?? []).map((child) => delayOf(child) + lengthOf(child))));
// How long something plays, without its delay.
export const lengthOf = (node: TimeNode): number => (once(node) * (node.autoReverse ? 2 : 1) * (typeof node.repeat === 'number' ? Math.max(node.repeat, 0) : 1)) / Math.abs(node.speed || 1);

const sequencesIn = (timing: Timing | undefined, path: Path): { readonly path: Path; readonly node: TimeNode }[] =>
  (timing?.root?.children ?? []).flatMap((node, i) => (isSequence(node) ? { path: [...path, 'root', 'children', i], node } : []));

// All animations of a slide, layout or master, in the order in which they play.
export function animationsOf(presentation: Presentation, sheet: Path): Animation[] {
  const at = [...sheet, 'timing'], timing = new Draft(presentation).get<Timing>(at);
  return sequencesIn(timing, at).flatMap(({ path, node: sequence }) => effectsIn(sequence, path).map(({ path, node }): Animation => {
    const target = targetOf(node), clicked = sequence.nodeType === 'interactiveSeq' ? sequence.start?.[0]?.target?.shape : undefined;
    return {
      path, node, trigger: triggerOf(node), delay: delayOf(node), duration: once(node), ...(target?.shape !== undefined && { shape: target.shape }),
      ...(target?.paragraphs && { paragraphs: target.paragraphs }), ...(clicked !== undefined && { clicked }), ...effectOf(node),
    };
  }));
}

// The sequence with these effects in it. Clicks and groups that are the same as before stay the same objects.
function sequenceOf(old: TimeNode, effects: readonly TimeNode[]): TimeNode {
  type Together = { readonly delay: number; readonly effects: TimeNode[] };
  const clicks: { readonly started: boolean; readonly parts: Together[] }[] = [];
  for (const node of effects) {
    const trigger = triggerOf(node), click = clicks.at(-1), last = click?.parts.at(-1);
    if (!click || !last || trigger === 'click') clicks.push({ started: trigger === 'click', parts: [{ delay: 0, effects: [node] }] });
    else if (trigger === 'with') last.effects.push(node);
    else click.parts.push({ delay: last.delay + Math.max(...last.effects.map((effect) => delayOf(effect) + lengthOf(effect))), effects: [node] });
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
function rewrite(draft: Draft<Presentation>, path: Path, effects: readonly TimeNode[]): void {
  const sequence = draft.get<TimeNode>(path)!, timing = path.slice(0, 3), siblings = path.slice(0, -1);
  if (effects.length) return draft.turn(path, sequenceOf(sequence, effects));
  if (draft.get<readonly TimeNode[]>(siblings)!.length === 1) draft.set(timing, undefined);
  else draft.remove(siblings, path.at(-1) as number);
}

// ---- adding ----

export interface NewAnimation extends EffectOptions {
  readonly effectClass?: EffectClass;      // default 'entrance'
  readonly name: string;
  readonly trigger?: Trigger;              // default 'click'
  readonly delay?: number;
  readonly paragraphs?: boolean;           // the text comes paragraph by paragraph, those of deeper levels with the one above
  readonly clicked?: Place;                // a shape on the slide: a click on it plays this, whenever that may be
}

const hasLook = (drawing: Drawing): boolean => drawing.type === 'shape' && ((drawing.fill ? drawing.fill.type !== 'none' : (drawing.style?.fill?.index ?? 0) > 0) || (drawing.line?.fill ? drawing.line.fill.type !== 'none' : (drawing.style?.line?.index ?? 0) > 0));

// Gives the selected drawings an animation, after those that there are. Several play together, the first at the trigger.
export function addAnimation(document: Presentation, selection: DrawingSelection, choice: NewAnimation): Edit<AnimationSelection> {
  const { effectClass = 'entrance', name, trigger = 'click', delay = 0, clicked } = choice, draft = new Draft(document), added: TimeNode[] = [];
  const sheet = selection.drawings[0]?.path.slice(0, 2) ?? [];
  const shapes = selection.drawings.flatMap(({ path }) => { const drawing = drawingAt(document, path); return drawing && path[0] === sheet[0] && path[1] === sheet[1] ? drawing : []; });
  if (!shapes.length) return { ops: [], selection: { animations: [] } };
  const at = [...sheet, 'timing'], builds: Build[] = [];
  for (const drawing of shapes) {
    const group = nextGroup(draft.get<Timing>(at), drawing.id);
    const parts = choice.paragraphs ? paragraphsOf(drawing) : [];
    // Paragraph by paragraph each of the first level waits for a click, or for the one before if nobody is to click. The
    // shape itself, if there is anything to see of it, comes with the first.
    const next = trigger === 'click' ? 'click' : 'after', withShape = parts.length > 0 && hasLook(drawing);
    const targets: readonly (readonly [TimeTarget, Trigger])[] = parts.length
      ? [...(withShape ? [[{ shape: drawing.id, background: true }, 'with'] as const] : []), ...parts.map(({ index, level }, i) => [{ shape: drawing.id, paragraphs: [index, index] }, level || !i ? 'with' : next] as const)]
      : [[{ shape: drawing.id }, 'with']];
    for (const [target, own] of targets) {
      const { nodes, preset } = makeEffect(effectClass, name, target, choice), when = added.length ? own : trigger;
      added.push({ type: 'parallel', id: newTimeId(), fill: 'hold', nodeType: NODE_TYPES[when], preset, group, start: [{ delay }], children: nodes });
    }
    if (drawing.type === 'shape' && drawing.text) builds.push({ type: 'text', shape: drawing.id, group, ...(parts.length && { by: 'p' }), ...(hasLook(drawing) && { background: true }) });
    else if (drawing.type === 'chart') builds.push({ type: 'graphic', shape: drawing.id, group });
  }
  append(draft, at, added, builds, clicked && drawingAt(document, clicked.path)?.id);
  return { ops: compact(document, draft, at), selection: placesOf(draft.document, sheet, new Set(added.map(({ id }) => id))) };
}

// Puts effects at the end of a sequence: that of the slide, or that which a click on a shape plays.
function append(draft: Draft<Presentation>, at: Path, effects: readonly TimeNode[], builds: readonly Build[], clicked?: string): void {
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

const rootWith = (child: TimeNode): TimeNode => ({ type: 'parallel', id: newTimeId(), nodeType: 'tmRoot', duration: 'indefinite', restart: 'never', children: [child] });

// Videos and sounds have a part of their own beside the sequences, which waits for whatever plays them.
export function addPlayer(draft: Draft<Presentation>, sheet: Path, player: TimeNode): void {
  const root = [...sheet, 'timing', 'root'], children = draft.get<readonly TimeNode[]>([...root, 'children']);
  if (children) draft.insert([...root, 'children'], children.length, [player]);
  else draft.set(root, rootWith(player));
}
export const playerFor = (shape: string, kind: 'video' | 'audio'): TimeNode =>
  ({ type: kind, id: newTimeId(), fill: 'hold', start: [{ delay: 'indefinite' }], target: { shape }, media: { volume: 0.8 } });

// Gives copies of shapes the animations that the originals have. `ids` says which is whose copy.
export function copyAnimations(draft: Draft<Presentation>, sheet: Path, from: Timing | undefined, ids: ReadonlyMap<string, string>): void {
  const at = [...sheet, 'timing'], groups = new Map<string, number>(), groupOf = (shape: string, group: number): number => {
    const key = `${shape} ${group}`, known = groups.get(key) ?? nextGroup(draft.get<Timing>(at), ids.get(shape)!) + [...groups.keys()].filter((other) => other.startsWith(`${shape} `)).length;
    groups.set(key, known);
    return known;
  };
  for (const { node: sequence } of sequencesIn(from, [])) {
    const clicked = sequence.nodeType === 'interactiveSeq' ? sequence.start?.[0]?.target?.shape : undefined;
    if (clicked !== undefined && !ids.has(clicked)) continue;
    const effects = effectsIn(sequence, []).map(({ node }) => node).filter((node) => { const target = targetOf(node); return target?.shape !== undefined && ids.has(target.shape); });
    if (!effects.length) continue;
    const shapes = new Set(effects.map((node) => targetOf(node)!.shape!)), builds = (from?.builds ?? []).filter(({ shape }) => shapes.has(shape));
    const copied = effects.map((node) => copyOfNode(node, ids, node.group === undefined ? undefined : groupOf(targetOf(node)!.shape!, node.group)));
    append(draft, at, copied, builds.map((build) => ({ ...build, shape: ids.get(build.shape)!, group: groupOf(build.shape, build.group) })), clicked === undefined ? undefined : ids.get(clicked));
  }
  for (const node of from?.root?.children ?? []) if ((node.type === 'video' || node.type === 'audio') && ids.has(node.target?.shape ?? '')) addPlayer(draft, sheet, copyOfNode(node, ids, undefined));
}

// Gives the selected drawings the animations of another on the same slide, instead of what they have.
export function paintAnimations(document: Presentation, from: Place, selection: DrawingSelection): Edit<AnimationSelection> {
  const sheet = sheetOfDrawing(from.path), model = drawingAt(document, from.path), draft = new Draft(document);
  const ids = selection.drawings.flatMap(({ path }) => { const id = drawingAt(document, path)?.id; return sheet && id !== undefined && id !== model?.id && sheetOfDrawing(path)?.join('/') === sheet.join('/') ? id : []; });
  if (!sheet || !model || !ids.length) return { ops: [], selection: { animations: [] } };
  const timing = draft.get<Timing>([...sheet, 'timing']), old = animationsOf(document, sheet).filter(({ shape }) => shape !== undefined && ids.includes(shape));
  if (old.length) draft.add(...removeAnimations(document, { animations: old.map(({ path }) => ({ path })) }).ops);
  for (const id of ids) copyAnimations(draft, sheet, withoutPlayers(timing), new Map([[model.id, id]]));
  return { ops: draft.ops, selection: { animations: animationsOf(draft.document, sheet).filter(({ shape }) => shape !== undefined && ids.includes(shape)).map(({ path }) => ({ path })) } };
}
const withoutPlayers = (timing: Timing | undefined): Timing | undefined =>
  timing?.root?.children && { ...timing, root: { ...timing.root, children: timing.root.children.filter(({ type }) => type !== 'video' && type !== 'audio') } };

// With names of its own for its parts, so that what waits for one of them waits for that in the copy.
function copyOfNode(node: TimeNode, shapes: ReadonlyMap<string, string>, group: number | undefined): TimeNode {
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

// If there was no timing at all, it comes in as one thing.
const compact = (document: Presentation, draft: Draft<Presentation>, at: Path) => (new Draft(document).get(at) === undefined ? [{ path: at, set: draft.get(at) }] : draft.ops);

const placesOf = (document: Presentation, sheet: Path, ids: ReadonlySet<string | undefined>): AnimationSelection =>
  ({ animations: animationsOf(document, sheet).filter(({ node }) => ids.has(node.id)).map(({ path }) => ({ path })) });

const nextGroup = (timing: Timing | undefined, shape: string): number => Math.max(-1, ...(timing?.builds ?? []).filter((build) => build.shape === shape).map(({ group }) => group)) + 1;

const paragraphsOf = (drawing: Drawing): { readonly index: number; readonly level: number }[] =>
  (drawing.type === 'shape' ? drawing.text?.blocks ?? [] : []).filter(isParagraph).flatMap(({ content, props }, index) => (content.length ? { index, level: props.level ?? 0 } : []));

// ---- changing ----

// The selected animations by the sequences they are in.
function bySequence(document: Presentation, { animations }: AnimationSelection): { readonly path: Path; readonly effects: readonly TimeNode[]; readonly chosen: ReadonlySet<TimeNode> }[] {
  const found = new Map<string, { path: Path; effects: readonly TimeNode[]; chosen: Set<TimeNode> }>(), draft = new Draft(document);
  for (const { path } of animations) {
    const sequence = path.slice(0, -6), node = draft.get<TimeNode>(path), parent = draft.get<TimeNode>(sequence), key = sequence.join('/');
    if (!node || !parent || !isSequence(parent)) continue;
    const entry = found.get(key) ?? { path: sequence, effects: effectsIn(parent, sequence).map((effect) => effect.node), chosen: new Set<TimeNode>() };
    entry.chosen.add(node);
    found.set(key, entry);
  }
  // The last ones first, for a sequence that is left empty goes.
  return [...found.values()].sort((a, b) => (b.path.at(-1) as number) - (a.path.at(-1) as number));
}

export function removeAnimations(document: Presentation, selection: AnimationSelection): Edit<AnimationSelection> {
  const draft = new Draft(document);
  for (const { path, effects, chosen } of bySequence(document, selection)) {
    rewrite(draft, path, effects.filter((effect) => !chosen.has(effect)));
    dropBuilds(draft, path.slice(0, 3));
  }
  return { ops: draft.ops, selection: { animations: [] } };
}

// Builds that no effect belongs to any more.
function dropBuilds(draft: Draft<Presentation>, at: Path): void {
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

// Moves them, together, before the one that is at `to` in the list of their sequence.
export function moveAnimations(document: Presentation, selection: AnimationSelection, to: number): Edit<AnimationSelection> {
  const draft = new Draft(document), [first] = bySequence(document, selection).slice(-1);
  if (!first) return { ops: [], selection };
  const { path, effects, chosen } = first, moved = effects.filter((effect) => chosen.has(effect)), isOther = (effect: TimeNode): boolean => !chosen.has(effect);
  rewrite(draft, path, [...effects.slice(0, to).filter(isOther), ...moved, ...effects.slice(to).filter(isOther)]);
  return { ops: draft.ops, selection: draft.ops.length ? placesOf(draft.document, path.slice(0, 2), new Set(moved.map(({ id }) => id))) : selection };
}

export interface AnimationChange {
  readonly trigger?: Trigger;
  readonly delay?: number;
  readonly duration?: number;
  readonly repeat?: number | 'indefinite';
  readonly rewind?: boolean;               // goes back to how it was before
  readonly direction?: string;
}

export function setAnimations(document: Presentation, selection: AnimationSelection, change: AnimationChange): Edit<AnimationSelection> {
  const draft = new Draft(document), ids = new Set<string | undefined>();
  let sheet: Path = [];
  for (const { path, effects, chosen } of bySequence(document, selection)) {
    sheet = path.slice(0, 2);
    rewrite(draft, path, effects.map((effect) => { if (!chosen.has(effect)) return effect; ids.add(effect.id); return changed(effect, change); }));
  }
  return { ops: draft.ops, selection: draft.ops.length && !ids.has(undefined) ? placesOf(draft.document, sheet, ids) : selection };
}

function changed(node: TimeNode, { trigger, delay, duration, repeat, rewind, direction }: AnimationChange): TimeNode {
  let next = node;
  if (trigger) next = { ...next, nodeType: NODE_TYPES[trigger] };
  if (delay !== undefined) next = { ...next, start: [{ ...next.start?.[0], delay: Math.max(0, delay) }] };
  if (repeat !== undefined) { const { repeat: _, ...rest } = next; next = repeat === 1 ? rest : { ...rest, repeat }; }
  if (rewind !== undefined) next = { ...next, fill: rewind ? 'remove' : 'hold' };
  const known = effectOf(next), target = targetOf(next);
  if (direction !== undefined && known?.name && target) {
    const { nodes, preset } = makeEffect(known.effectClass, known.name, target, { duration: once(next), direction });
    next = { ...next, preset, children: nodes };
  }
  const long = once(next);
  return duration !== undefined && duration > 0 && long > 0.001 ? { ...next, children: (next.children ?? []).map((child) => stretched(child, duration / long)) } : next;
}

// Takes that many times as long. What happens in a moment goes on doing so, at its time.
function stretched(node: TimeNode, by: number): TimeNode {
  const round = (seconds: number): number => Math.round(seconds * 1000) / 1000, moment = node.duration === 0.001;
  const delay = node.start?.[0]?.delay, later = typeof delay === 'number' && delay > 0;
  return {
    ...node, ...(typeof node.duration === 'number' && !moment && { duration: round(node.duration * by) }),
    ...(later && { start: [{ ...node.start![0], delay: moment ? Math.max(0, round((delay + 0.001) * by - 0.001)) : round(delay * by) }] }),
    ...(node.children && { children: node.children.map((child) => stretched(child, by)) }),
  };
}

// ---- when shapes go ----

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

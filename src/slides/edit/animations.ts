// Animations as people think of them: a list, in which each plays at a click, with the one before it, or after that (timing.ts
// has the tree that they are in). What there is to choose from is in `slides/edit/effects`.
import { entryOf } from '../../core/entries.ts';
import { Draft, drawingAt, newNumber, type DrawingSelection, type Place } from '../../core/drawing/edit/index.ts';
import type { DiagramFrame, Drawing } from '../../core/drawing/model.ts';
import type { Edit, Path } from '../../core/document/op.ts';
import type { Color } from '../../core/color.ts';
import type { Fitting } from '../layout/index.ts';
import type { Build, Presentation, TimeNode, TimeTarget, Timing } from '../model.ts';
import { sheetAt } from './context.ts';
import { CLASSES, makeEffect, stretched, type Effect, type EffectClass, type EffectOptions } from './effect.ts';
import { hasLook, piecesIn, piecesOf, type Pieces } from './pieces.ts';
import { append, copyOfNode, delayOf, dropBuilds, effectsIn, isSequence, newTimeId, nextGroup, NODE_TYPES, once, rewrite, rootWith, sequencesIn, targetOf, triggerOf, type Trigger } from './timing.ts';
import { sheetOfDrawing } from './timing-check.ts';

export interface AnimationSelection {
  readonly animations: readonly Place[];   // paths of the effects in a slide's timing
}

export interface Animation {
  readonly path: Path;
  readonly node: TimeNode;                 // `effectOf` of slides/edit/effects tells its name and direction
  readonly trigger: Trigger;
  readonly delay: number;
  readonly duration: number;               // once, and for one letter if they take their turns
  readonly shape?: string;
  readonly paragraphs?: readonly [first: number, last: number];
  readonly part?: TimeTarget['part'];      // of a chart or of SmartArt
  readonly clicked?: string;               // the shape whose click plays it, if not a click anywhere
  readonly effectClass?: EffectClass;
}

const CLASS_OF = Object.fromEntries(Object.entries(CLASSES).map(([name, own]) => [own, name])) as Readonly<Record<string, EffectClass | undefined>>;

// All animations of a slide, layout or master, in the order in which they play.
export function animationsOf(presentation: Presentation, sheet: Path): Animation[] {
  const at = [...sheet, 'timing'], timing = new Draft(presentation).get<Timing>(at);
  return sequencesIn(timing, at).flatMap(({ path, node: sequence }) => effectsIn(sequence, path).map(({ path, node }): Animation => {
    const target = targetOf(node), effectClass = entryOf(CLASS_OF, node.preset?.class ?? ''), clicked = sequence.nodeType === 'interactiveSeq' ? sequence.start?.[0]?.target?.shape : undefined;
    return {
      path, node, trigger: triggerOf(node), delay: delayOf(node), duration: once(node), ...(target?.shape !== undefined && { shape: target.shape }),
      ...(target?.paragraphs && { paragraphs: target.paragraphs }), ...(target?.part && { part: target.part }), ...(clicked !== undefined && { clicked }), ...(effectClass && { effectClass }),
    };
  }));
}

// ---- adding ----

export interface NewAnimation extends EffectOptions {
  readonly effect: Effect;                 // one of `EFFECTS`
  readonly trigger?: Trigger;              // default 'click'
  readonly delay?: number;
  readonly pieces?: Pieces;                // a text paragraph by paragraph, a chart by its series, SmartArt by its points
  readonly letters?: TimeNode['iterate'] | null; // its text comes word by word or letter by letter; null: in one, also if the effect usually is not
  readonly clicked?: Place;                // a shape on the slide: a click on it plays this, whenever that may be
}

// Gives the selected drawings an animation, after those that there are. Several play together, the first at the trigger. The
// `fitting` tells how SmartArt that has been edited is drawn now, for its arrows to come with its points.
export function addAnimation(document: Presentation, selection: DrawingSelection, choice: NewAnimation, fitting?: Fitting): Edit<AnimationSelection> {
  const { effect, trigger = 'click', delay = 0, clicked, pieces, letters = effect.pieces } = choice, draft = new Draft(document), added: TimeNode[] = [], builds: Build[] = [];
  const sheet = selection.drawings[0]?.path.slice(0, 2) ?? [], at = [...sheet, 'timing'];
  for (const { path } of selection.drawings) {
    const drawing = path[0] === sheet[0] && path[1] === sheet[1] ? drawingAt(document, path) : undefined;
    if (!drawing) continue;
    const { nodes, preset } = makeEffect(effect, { shape: drawing.id }, choice, document), group = nextGroup(draft.get<Timing>(at), drawing.id);
    const whole: TimeNode = {
      type: 'parallel', id: newTimeId(), fill: nodes.every(({ fill }) => fill === 'remove') ? 'remove' : 'hold', nodeType: NODE_TYPES[added.length ? 'with' : trigger], preset, group, start: [{ delay }], ...effect.whole,
      ...(letters && drawing.type === 'shape' && drawing.text && { iterate: letters }), children: nodes,
    };
    const { effects, build } = inPieces(document, drawing, whole, pieces, shapesFor(document, path, drawing, fitting));
    added.push(...effects);
    if (build) builds.push(build);
  }
  if (!added.length) return { ops: [], selection: { animations: [] } };
  append(draft, at, added, builds, clicked && drawingAt(document, clicked.path)?.id);
  return { ops: compact(document, draft, at), selection: placesOf(draft.document, sheet, new Set(added.map(({ id }) => id))) };
}

// An effect on a whole drawing, for its pieces. The first plays when the whole would have; each further step waits for a click,
// or for the one before it if nobody is to click.
export function inPieces(document: Presentation, drawing: Drawing, given: TimeNode, pieces: Pieces | undefined, drawn?: readonly Drawing[]): { readonly effects: readonly TimeNode[]; readonly build?: Build } {
  // A build is that of the effects with its number, which some files leave out.
  const { id: shape } = drawing, group = given.group ?? 0, whole = ['shape', 'chart', 'diagram'].includes(drawing.type) ? { ...given, group } : given, taken = pieces && piecesOf(document, drawing, pieces, drawn), trigger = triggerOf(whole), own = (build: Pick<Build, 'type'> & Partial<Build>): Build => ({ shape, group, ...build });
  if (!taken) {
    const build = drawing.type === 'shape' && drawing.text ? own({ type: 'text', ...(hasLook(drawing) && { background: true }) }) : drawing.type === 'chart' || drawing.type === 'diagram' ? own({ type: 'graphic' }) : undefined;
    return { effects: [retargeted(whole, { shape })], ...(build && { build }) };
  }
  const waits = pieces?.after === undefined ? (trigger === 'click' ? 'click' : 'after') : 'after';
  const effects = taken.steps.flatMap((targets, step) => targets.map((target, i): TimeNode => {
    const { iterate, ...node } = copyOfNode(retargeted(whole, target)), isLater = step > 0 && i === 0;
    return {
      ...node, ...(iterate && !target.background && { iterate }), nodeType: NODE_TYPES[i ? 'with' : isLater ? waits : trigger],
      ...(isLater && pieces?.after !== undefined && { start: [{ ...node.start?.[0], delay: pieces.after }] }),
    };
  }));
  return { effects, build: own(taken.build) };
}

export function shapesFor(document: Presentation, path: Path, drawing: Drawing, fitting: Fitting | undefined): readonly Drawing[] | undefined {
  const sheet = fitting?.diagram && drawing.type === 'diagram' ? sheetAt(document, path) : undefined;
  return sheet && fitting!.diagram!(drawing as DiagramFrame, sheet);
}

export const retargeted = (node: TimeNode, target: TimeTarget): TimeNode => {
  const { children, followers } = node, all = (nodes: readonly TimeNode[]): TimeNode[] => nodes.map((one) => retargeted(one, target));
  return { ...node, ...(node.target && { target }), ...(children && { children: all(children) }), ...(followers && { followers: all(followers) }) };
};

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
  const at = [...sheet, 'timing'], groups = new Map<string, number>(), left = new Set(from?.builds), groupOf = (shape: string, group: number): number => {
    const key = `${shape} ${group}`, known = groups.get(key) ?? nextGroup(draft.get<Timing>(at), ids.get(shape)!) + [...groups.keys()].filter((other) => other.startsWith(`${shape} `)).length;
    groups.set(key, known);
    return known;
  };
  for (const { node: sequence } of sequencesIn(from, [])) {
    const clicked = sequence.nodeType === 'interactiveSeq' ? sequence.start?.[0]?.target?.shape : undefined;
    if (clicked !== undefined && !ids.has(clicked)) continue;
    const effects = effectsIn(sequence, []).map(({ node }) => node).filter((node) => { const target = targetOf(node); return target?.shape !== undefined && ids.has(target.shape); });
    if (!effects.length) continue;
    const isOf = ({ shape, group }: Build, node: TimeNode): boolean => shape === targetOf(node)!.shape && group === (node.group ?? 0), builds = [...left].filter((build) => effects.some((node) => isOf(build, node)));
    for (const build of builds) left.delete(build); // the same effects may be in another sequence
    const copied = effects.map((node) => copyOfNode(node, ids, node.group === undefined && !from?.builds?.some((build) => isOf(build, node)) ? undefined : groupOf(targetOf(node)!.shape!, node.group ?? 0)));
    append(draft, at, copied, builds.map((build) => ({ ...build, shape: ids.get(build.shape)!, group: groupOf(build.shape, build.group) })), clicked === undefined ? undefined : ids.get(clicked));
  }
  for (const node of from?.root?.children ?? []) if ((node.type === 'video' || node.type === 'audio') && ids.has(node.target?.shape ?? '')) addPlayer(draft, sheet, copyOfNode(node, ids, undefined));
}

// What was made of one animation: all of a group that does the same.
const keyOf = (node: TimeNode): string => [targetOf(node)?.shape, node.group ?? (targetOf(node)?.paragraphs ? '' : node.id), node.preset?.class, node.preset?.id].join(' ');

// Gives the selected drawings the animations of another on the same slide, instead of what they have. One that comes piece by
// piece does so by the pieces of each: a text by its own paragraphs; and in one if it has no such pieces.
export function paintAnimations(document: Presentation, from: Place, selection: DrawingSelection, fitting?: Fitting): Edit<AnimationSelection> {
  const sheet = sheetOfDrawing(from.path), model = drawingAt(document, from.path), draft = new Draft(document);
  const targets = selection.drawings.flatMap(({ path }) => { const drawing = drawingAt(document, path); return sheet && drawing && drawing.id !== model?.id && sheetOfDrawing(path)?.join('/') === sheet.join('/') ? { path, drawing } : []; });
  if (!sheet || !model || !targets.length) return { ops: [], selection: { animations: [] } };
  const at = [...sheet, 'timing'], timing = draft.get<Timing>(at), isTheirs = ({ shape }: Animation): boolean => targets.some(({ drawing }) => drawing.id === shape), old = animationsOf(document, sheet).filter(isTheirs);
  if (old.length) draft.add(removeAnimations(document, { animations: old.map(({ path }) => ({ path })) }).ops);
  for (const { path, drawing } of targets) {
    const drawn = shapesFor(document, path, drawing, fitting), groups = new Map<number | undefined, number>();
    for (const { node: sequence } of sequencesIn(timing, [])) {
      const clicked = sequence.nodeType === 'interactiveSeq' ? sequence.start?.[0]?.target?.shape : undefined, done = new Set<string>();
      for (const { node } of effectsIn(sequence, [])) {
        const key = keyOf(node);
        if (targetOf(node)?.shape !== model.id || done.has(key)) continue;
        done.add(key);
        const known = groups.get(node.group), group = known ?? nextGroup(draft.get<Timing>(at), drawing.id) + groups.size, build = timing!.builds?.find((one) => one.shape === model.id && one.group === node.group);
        groups.set(node.group, group);
        const made = inPieces(document, drawing, copyOfNode(node, undefined, group), build && piecesIn(build), drawn);
        append(draft, at, made.effects, made.build && known === undefined ? [made.build] : [], clicked === model.id ? drawing.id : clicked);
      }
    }
  }
  return { ops: draft.ops, selection: { animations: animationsOf(draft.document, sheet).filter(isTheirs).map(({ path }) => ({ path })) } };
}

// If there was no timing at all, it comes in as one thing.
const compact = (document: Presentation, draft: Draft<Presentation>, at: Path) => (new Draft(document).get(at) === undefined ? [{ path: at, set: draft.get(at) }] : draft.ops);

const placesOf = (document: Presentation, sheet: Path, ids: ReadonlySet<string | undefined>): AnimationSelection =>
  ({ animations: animationsOf(document, sheet).filter(({ node }) => ids.has(node.id)).map(({ path }) => ({ path })) });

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

// Moves them, together, before the one that is at `to` in the list of their sequence.
export function moveAnimations(document: Presentation, selection: AnimationSelection, to: number): Edit<AnimationSelection> {
  const draft = new Draft(document), [first] = bySequence(document, selection).slice(-1);
  if (!first) return { ops: [], selection };
  const { path, effects, chosen } = first, moved = effects.filter((effect) => chosen.has(effect)), isOther = (effect: TimeNode): boolean => !chosen.has(effect);
  rewrite(draft, path, [...effects.slice(0, to).filter(isOther), ...moved, ...effects.slice(to).filter(isOther)]);
  return { ops: draft.ops, selection: draft.ops.length ? placesOf(draft.document, path.slice(0, 2), new Set(moved.map(({ id }) => id))) : selection };
}

export interface AnimationChange extends EffectOptions {
  readonly trigger?: Trigger;
  readonly delay?: number;
  readonly repeat?: number | 'indefinite';
  readonly rewind?: boolean;               // goes back to how it was before
  readonly letters?: TimeNode['iterate'] | null; // text comes word by word or letter by letter, or, with null, in one
  // The shares of its time in which it gets going and comes to rest, or, instead of coming to rest, swings past its end and back.
  readonly smooth?: { readonly start?: number; readonly end?: number; readonly bounce?: number };
  readonly andBack?: boolean;              // to its end and back again
  readonly afterwards?: 'nothing' | 'hide' | 'hideAtClick' | { readonly color: Color }; // once it is over: gone, gone at the next click, dimmed
  readonly effect?: Effect;                // another one; or the same, for `direction` and `value` to be others
}

export function setAnimations(document: Presentation, selection: AnimationSelection, change: AnimationChange): Edit<AnimationSelection> {
  const draft = new Draft(document), ids = new Set<string | undefined>();
  let sheet: Path = [];
  for (const { path, effects, chosen } of bySequence(document, selection)) {
    sheet = path.slice(0, 2);
    rewrite(draft, path, effects.map((effect) => { if (!chosen.has(effect)) return effect; ids.add(effect.id); return changed(effect, change, document); }));
  }
  return { ops: draft.ops, selection: draft.ops.length && !ids.has(undefined) ? placesOf(draft.document, sheet, ids) : selection };
}

function changed(node: TimeNode, change: AnimationChange, slide: Presentation): TimeNode {
  const { trigger, delay, duration, repeat, rewind, letters, smooth, andBack, afterwards, effect } = change, target = targetOf(node);
  let next = node;
  if (trigger) next = { ...next, nodeType: NODE_TYPES[trigger] };
  if (delay !== undefined) next = { ...next, start: [{ ...next.start?.[0], delay: Math.max(0, delay) }] };
  if (repeat !== undefined) next = without(next, 'repeat', repeat === 1 ? undefined : repeat);
  if (rewind !== undefined) next = { ...next, fill: rewind ? 'remove' : 'hold' };
  if (letters !== undefined && !target?.background) next = without(next, 'iterate', letters ?? undefined);
  if (effect && target) {
    const isSame = node.preset?.id === effect.id && node.preset.class === CLASSES[effect.class], long = once(node);
    const { nodes, preset } = makeEffect(effect, target, { ...change, duration: duration ?? (isSame && long ? long : effect.duration) }, slide);
    if (!isSame) next = without(without(next, 'accelerate', effect.whole?.accelerate), 'decelerate', effect.whole?.decelerate);
    next = { ...next, preset, children: nodes };
  }
  if (smooth) next = bounced(without(without(next, 'accelerate', smooth.start || undefined), 'decelerate', (!smooth.bounce && smooth.end) || undefined), smooth.bounce || undefined);
  if (andBack !== undefined) next = without(next, 'autoReverse', andBack || undefined);
  if (afterwards !== undefined && target) next = without(next, 'followers', followersFor(afterwards, target, next.followers));
  const now = once(next);
  return duration !== undefined && duration > 0 && now > 0.001 ? { ...next, children: (next.children ?? []).map((child) => stretched(child, duration / now)) } : next;
}

function without<K extends keyof TimeNode>(node: TimeNode, key: K, value: TimeNode[K] | undefined): TimeNode {
  const { [key]: _, ...rest } = node;
  return (value === undefined ? rest : { ...rest, [key]: value }) as TimeNode;
}

const SPRUNG: ReadonlySet<TimeNode['type']> = new Set(['animate', 'motion', 'rotate', 'scale']);
function bounced(node: TimeNode, share: number | undefined): TimeNode {
  const own = SPRUNG.has(node.type) && node.bounce !== share ? without(node, 'bounce', share) : node;
  return own.children?.length ? { ...own, children: own.children.map((child) => bounced(child, share)) } : own;
}

// Sounds stay when it is said what is to become of the shape.
function followersFor(afterwards: NonNullable<AnimationChange['afterwards']>, target: TimeTarget, old: readonly TimeNode[] = []): readonly TimeNode[] | undefined {
  const rest = old.filter(({ afterEffect }) => !afterEffect), common = { duration: 0.001, fill: 'hold', target, follows: afterwards === 'hide' ? 'sameClick' : 'nextClick', afterEffect: true } as const;
  const own: TimeNode | undefined = afterwards === 'nothing' ? undefined
    : typeof afterwards === 'object' ? { ...common, type: 'color', colorSpace: 'rgb', attribute: ['ppt_c'], to: afterwards } : { ...common, type: 'set', attribute: ['style.visibility'], to: 'hidden' };
  const all = own ? [...rest, own] : rest;
  return all.length ? all : undefined;
}

// Takes what the selected animations are on into other pieces, or puts it together again: `null`. Goes for all of what was
// taken apart at once, of which one needs to be selected.
export function setPieces(document: Presentation, selection: AnimationSelection, pieces: Pieces | null, fitting?: Fitting): Edit<AnimationSelection> {
  const draft = new Draft(document), ids = new Set<string | undefined>();
  let sheet: Path = [];
  for (const { path, effects, chosen } of bySequence(document, selection)) {
    sheet = path.slice(0, 2);
    const done = new Set<string>(), keys = new Set([...chosen].map(keyOf)), builds = new Map<string, Build>();
    const shapes = draft.get<readonly Drawing[]>([...sheet, 'shapes']) ?? [];
    const next = effects.flatMap((effect): readonly TimeNode[] => {
      const key = keyOf(effect), drawing = keys.has(key) ? shapes.find(({ id }) => id === targetOf(effect)?.shape) : undefined;
      if (!drawing) return [effect];
      if (done.has(key)) return [];
      done.add(key);
      // One that is for the text says more of how it comes than the one for the shape around it.
      const all = effects.filter((other) => keyOf(other) === key), model = all.find(({ iterate }) => iterate) ?? effect, made = inPieces(document, drawing, { ...model, nodeType: effect.nodeType!, start: effect.start! }, pieces ?? undefined, shapesFor(document, [...sheet, 'shapes'], drawing, fitting));
      if (made.build) builds.set(`${made.build.shape} ${made.build.group}`, made.build);
      for (const { id } of made.effects) ids.add(id);
      return made.effects;
    });
    rewrite(draft, path, next);
    const at = [...sheet, 'timing', 'builds'], old = draft.get<readonly Build[]>(at) ?? [];
    if (old.length || builds.size) draft.become(at, [...old.map((build) => { const key = `${build.shape} ${build.group}`, own = builds.get(key); builds.delete(key); return own ?? build; }), ...builds.values()]);
  }
  return { ops: draft.ops, selection: ids.size ? placesOf(draft.document, sheet, ids) : selection };
}

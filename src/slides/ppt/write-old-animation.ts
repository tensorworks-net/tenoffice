// How shapes come in for PowerPoint 95 to 2000, which do not know the tree that later versions have (AnimationInfoAtom,
// MS-PPT 2.8.2): the opposite of old-animation.ts. As PowerPoint does it, only shapes that are not in groups and whose
// first effect lets them come in have one, and media that begin by themselves or with a click on the slide.
import type { ColorContext } from '../../core/color.ts';
import type { Drawing } from '../../core/drawing/model.ts';
import { bytes, concat } from '../../core/ole/records.ts';
import type { Build, TimeNode, TimeTarget, Timing } from '../model.ts';
import { oldNumberOf } from './old-animation.ts';
import { writeIndexedColor } from './text-style.ts';

const BACKWARDS = 0x1, AUTOMATIC = 0x4, SOUND = 0x10, PLAY = 0x100, ALONE = 0x400, BACKGROUND = 0x4000;
const NO_BUILD = 0, WHOLE = 1, BY_LEVEL = 2, DEEPEST = 6;
const PLAY_FROM = 1;                       // the number of the effect that lets media begin
const NOT_DIMMED = bytes('u4', 0x07000000), ONE_SLIDE = 1;

export interface OldAnimationContext {
  readonly colors: ColorContext;
  sound(media: string, name?: string): number;
}

// By the ids of the shapes.
export function writeOldAnimations({ root, builds = [] }: Timing, shapes: readonly Drawing[], context: OldAnimationContext): Map<string, Uint8Array> {
  const found = new Map<string, Uint8Array>(), byId = new Map(shapes.map((shape) => [shape.id, shape])), seen = new Set<string>();
  let order = 0;
  for (const effect of effectsOf(root)) {
    const target = targetOf(effect), id = target?.shape, shape = id === undefined ? undefined : byId.get(id);
    if (!shape || seen.has(shape.id)) continue;
    seen.add(shape.id);
    const { class: kind, id: number } = effect.preset!, plays = kind === 'mediacall' && number === PLAY_FROM;
    if (kind === 'entr' || plays) found.set(shape.id, writeOld(effect, plays, ++order, builds.filter((build) => build.shape === shape.id), context));
  }
  return found;
}

// What the slide does by itself or on clicks anywhere, in its order.
function effectsOf(root: TimeNode | undefined): TimeNode[] {
  const effects: TimeNode[] = [];
  const visit = (node: TimeNode, isMain: boolean): void => {
    if (isMain && node.preset) effects.push(node);
    else for (const child of node.children ?? []) visit(child, isMain || child.nodeType === 'mainSeq');
  };
  if (root) visit(root, root.nodeType === 'mainSeq');
  return effects;
}

function targetOf(node: TimeNode): TimeTarget | undefined {
  if (node.target?.shape !== undefined) return node.target;
  for (const child of node.children ?? []) {
    const target = targetOf(child);
    if (target) return target;
  }
  return undefined;
}

function writeOld(node: TimeNode, plays: boolean, order: number, builds: readonly Build[], { colors, sound }: OldAnimationContext): Uint8Array {
  const { nodeType, preset, start, iterate, followers = [] } = node, automatic = nodeType !== 'clickEffect', delay = start?.[0]?.delay;
  const heard = followers.map(({ target }) => target?.sound).find((each) => each?.media !== undefined), number = heard ? sound(heard.media!, heard.name) : 0;
  const text = builds.find(({ type, by }) => type === 'text' && by === 'p'), after = followers.find(({ afterEffect }) => afterEffect);
  const [effect, direction] = plays ? [0, 0] : oldNumberOf(preset!);
  // Text comes in with its shape, unless that is said to stay behind.
  const withShape = !plays && builds.every(({ type, background }) => type !== 'chart' && (type !== 'text' || background));
  const flags = ALONE | (automatic ? AUTOMATIC : 0) | (number ? SOUND : 0) | (plays ? PLAY : 0) | (withShape ? BACKGROUND : 0) | (text?.backwards ? BACKWARDS : 0);
  return concat([
    after?.type === 'color' && typeof after.to === 'object' && 'color' in after.to ? writeIndexedColor(after.to.color, colors) : NOT_DIMMED,
    bytes('u2 u2 u4 i4 i2 u2', flags, 0, number, automatic && typeof delay === 'number' ? Math.round(delay * 1000) : 0, order, ONE_SLIDE),
    bytes('u1', plays ? NO_BUILD : text ? Math.min(BY_LEVEL + (text.level ?? 1) - 1, DEEPEST) : WHOLE, effect, direction, plays ? 0 : afterOf(after), iterate?.by === 'word' ? 1 : iterate?.by === 'letter' ? 2 : 0, 0, 0, 0),
  ]);
}

// What becomes of the shape: another color, gone with the next click, gone at once.
const afterOf = (after: TimeNode | undefined): number => (!after ? 0 : after.type === 'color' ? 1 : after.to !== 'hidden' ? 0 : after.follows === 'nextClick' ? 2 : 3);

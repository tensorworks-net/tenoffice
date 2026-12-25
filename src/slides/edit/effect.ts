// What an animation does, as data: the parts that PowerPoint writes for it, at the pace it usually has. All that there are to
// choose from are an entry point of their own, `slides/edit/effects`. Here one of them is made into what plays for a shape.
import { entryOf } from '../../core/entries.ts';
import type { TimeNode, TimeTarget, TimeValue } from '../model.ts';

export type EffectClass = 'entrance' | 'exit' | 'emphasis' | 'path' | 'media';
export const CLASSES: Readonly<Record<EffectClass, string>> = { entrance: 'entr', exit: 'exit', emphasis: 'emph', path: 'path', media: 'mediacall' };

export interface Effect {
  readonly class: EffectClass;
  readonly id: number;                     // the number that PowerPoint gave it
  readonly name: string;
  readonly duration: number;               // seconds
  readonly parts: readonly TimeNode[];     // in that time, without a target. '{value}' in them is the option, '{x}' what the way says
  readonly whole?: Pick<TimeNode, 'accelerate' | 'decelerate'>; // how all of it goes together
  readonly ways?: Readonly<Record<string, Way>>; // its directions, the usual one first
  readonly takes?: { readonly kind: 'color' | 'angle' | 'scale' | 'opacity' | 'size' | 'font' | 'path'; readonly value: TimeValue }; // what there is to choose, and what it usually is
  readonly pieces?: TimeNode['iterate'];   // text comes like this unless told otherwise
}
export interface Way {
  readonly subtype: number;                // PowerPoint's number for it
  readonly says?: Readonly<Record<string, TimeValue>>;
  readonly parts?: readonly TimeNode[];    // instead of those of the effect
}

export interface EffectOptions {
  readonly direction?: string;             // one of its ways
  readonly duration?: number;
  readonly value?: TimeValue;              // for what it takes: a color, degrees, { x: 1.5, y: 1.5 }, a share; a path in fractions of the slide: 'M 0 0 L 0.25 0 E'
}

// The parts of an effect for something, and the number it has in files.
export function makeEffect(effect: Effect, target: TimeTarget, options: EffectOptions, slide: { readonly width: number; readonly height: number }): { readonly nodes: readonly TimeNode[]; readonly preset: NonNullable<TimeNode['preset']> } {
  const { ways = {}, takes, duration } = effect, way = entryOf(ways, options.direction ?? '') ?? Object.values(ways)[0];
  const wanted = options.value ?? (takes?.kind === 'path' ? inShares(String(takes.value), slide) : takes?.value), value = takes?.kind === 'size' || takes?.kind === 'opacity' ? String(wanted) : wanted;
  const says = { ...way?.says, ...(value !== undefined && { value }) };
  const pace = (options.duration ?? duration) / duration;
  return {
    nodes: (way?.parts ?? effect.parts).map((part) => ({ ...stretched(filled(part, says), pace), target })),
    preset: { class: CLASSES[effect.class], id: effect.id, subtype: way?.subtype ?? 0 },
  };
}

// The paths there are to choose from are in thousandths of the slide's width both ways, so that a circle is one on every slide.
function inShares(path: string, { width, height }: { readonly width: number; readonly height: number }): string {
  let count = 0;
  return path.replace(/-?\d+/g, (number) => String(Math.round(Number(number) * (count++ % 2 ? width / height : 1) * 100) / 100_000));
}

function filled<T>(value: T, says: Readonly<Record<string, TimeValue>>): T {
  if (typeof value === 'string') {
    const [whole, name] = /^\{(\w+)\}$/.exec(value) ?? [];
    return (whole ? entryOf(says, name!) : value.replace(/\{(\w+)\}/g, (_, one: string) => String(entryOf(says, one)))) as T;
  }
  if (Array.isArray(value)) return value.map((one) => filled(one as unknown, says)) as T;
  return (typeof value === 'object' && value ? Object.fromEntries(Object.entries(value).flatMap(([key, one]) => (one === undefined ? [] : [[key, filled(one as unknown, says)]]))) : value) as T;
}

const round = (seconds: number): number => Math.round(seconds * 1000) / 1000;

// Takes that many times as long. What happens in a moment goes on doing so, at its time.
export function stretched(node: TimeNode, by: number): TimeNode {
  if (by === 1) return node;
  const moment = node.duration === 0.001, delay = node.start?.[0]?.delay, later = typeof delay === 'number' && delay > 0;
  return {
    ...node, ...(typeof node.duration === 'number' && !moment && { duration: round(node.duration * by) }),
    ...(later && { start: [{ ...node.start![0], delay: moment ? Math.max(0, round((delay + 0.001) * by - 0.001)) : round(delay * by) }] }),
    ...(node.children && { children: node.children.map((child) => stretched(child, by)) }),
  };
}

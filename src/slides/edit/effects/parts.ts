// The words that the tables of effects are written in, and how something goes out as it came in.
import type { TimeNode, TimeValue } from '../../model.ts';
import type { Effect, Way } from '../effect.ts';

export type More = Partial<TimeNode> & { readonly at?: number }; // `at`: when it begins, in seconds
const timed = ({ at, ...more }: More): Partial<TimeNode> => ({ ...more, ...(at && { start: [{ delay: at }] }) });

export const set = (attribute: string, to: TimeValue, more: More = {}): TimeNode => ({ type: 'set', attribute: [attribute], to, ...timed(more) });
export const mask = (effect: string, more: More = {}): TimeNode => ({ type: 'effect', transition: 'in', effect, ...timed(more) });
export const scale = (from: number | readonly [number, number] | undefined, to: number | readonly [number, number], more: More = {}): TimeNode => {
  const point = (value: number | readonly [number, number]): TimeValue => (typeof value === 'number' ? { x: value, y: value } : { x: value[0], y: value[1] });
  return { type: 'scale', ...(from !== undefined && { from: point(from) }), to: point(to), ...timed(more) };
};
export const animate = (attribute: string, from: TimeValue, to: TimeValue, more: More = {}): TimeNode =>
  ({ type: 'animate', fill: 'hold', steps: 'linear', valueType: 'number', attribute: [attribute], keyframes: [{ at: 0, value: from }, { at: 1, value: to }], ...timed(more) });
// By a formula, in which $ goes from one number to the other.
export const formula = (attribute: string, text: string, from = 0, to = 1, more: More = {}): TimeNode =>
  ({ ...animate(attribute, from, to, more), keyframes: [{ at: 0, value: from, formula: text }, { at: 1, value: to }] });
// From one value to the next at once.
export const discrete = (attribute: string, valueType: 'string' | 'color', keyframes: TimeNode['keyframes'], more: More = {}): TimeNode => ({ type: 'animate', steps: 'discrete', valueType, attribute: [attribute], keyframes, ...timed(more) });

// Parts that say nothing of their time take all of it.
export const lasting = (duration: number, parts: readonly TimeNode[]): TimeNode[] => parts.map((part) => ({ duration, ...part }));
export const inWays = (duration: number, ways: Readonly<Record<string, Way>> | undefined): Pick<Effect, 'ways'> =>
  (ways ? { ways: Object.fromEntries(Object.entries(ways).map(([name, way]) => [name, way.parts ? { ...way, parts: lasting(duration, way.parts) } : way])) } : {});

const VISIBLE = 'style.visibility';
export const appearing: TimeNode = { ...set(VISIBLE, 'visible', { fill: 'hold' }), duration: 0.001, start: [{ delay: 0 }] };
const goneAfter = (seconds: number): TimeNode => ({ ...set(VISIBLE, 'hidden', { fill: 'hold' }), duration: 0.001, start: [{ delay: Math.max(0, Math.round((seconds - 0.001) * 1000) / 1000) }] });

// ---- backwards ----

const swapped = <T>({ from, to }: { readonly from?: T; readonly to?: T }): { readonly from?: T; readonly to?: T } => ({ ...(to !== undefined && { from: to }), ...(from !== undefined && { to: from }) });
// '#ppt_x' is where something lies. What goes out begins where it is by then.
const asItIs = <T extends TimeValue | undefined>(value: T): T => (typeof value === 'string' ? value.replaceAll('#', '') : value) as T;
const backwards = (filter: string): string => filter.split(';').reverse().map((pair) => pair.split(',').map((one) => Number((1 - Number(one)).toFixed(4))).join(',')).join('; ');

function backward(node: TimeNode, whole: number): TimeNode {
  const { accelerate, decelerate, start, fill: _, timeFilter, keyframes, from, to, ...rest } = node, length = node.duration as number;
  const begins = Math.round((whole - length - Number(start?.[0]?.delay ?? 0)) * 1000) / 1000, last = begins + length >= whole - 0.0005;
  const turned = keyframes?.map(({ at, value }) => ({ at: 1 - Number(at), value: asItIs(value)! })).reverse();
  return {
    ...rest, ...(begins > 0 && { start: [{ delay: begins }] }), ...(!last && { fill: 'hold' as const }), ...(decelerate && { accelerate: decelerate }), ...(accelerate && { decelerate: accelerate }), ...(timeFilter && { timeFilter: backwards(timeFilter) }),
    ...(turned && { keyframes: turned.map((frame, i) => { const text = !i && keyframes!.find(({ formula: one }) => one)?.formula; return text ? { ...frame, formula: asItIs(text) } : frame; }) }),
    ...swapped({ from: asItIs(from), to: asItIs(to) }), ...(node.type === 'effect' && { transition: 'out' as const }),
  };
}

// What comes in is seen from the start, what goes out is gone at the end.
export const leaving = (duration: number, parts: readonly TimeNode[]): TimeNode[] => [...parts.filter((part) => part !== appearing).map((part) => backward(part, duration)).reverse(), goneAfter(duration)];

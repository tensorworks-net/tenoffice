// All effects that PowerPoint has to choose from: to come, to go, to be noticed, to move along a path, and what is done with
// videos and sounds. Each is data (`Effect`), for `addAnimation`; what a file has is found by `effectOf`.
import type { TimeNode } from '../../model.ts';
import { CLASSES, type Effect, type EffectClass } from '../effect.ts';
import { EMPHASES, MEDIA } from './emphases.ts';
import { ENTRANCES, EXITS } from './passing.ts';
import { PATHS } from './paths.ts';

export type { PassingName } from './passing.ts';
export const EFFECTS = { entrance: ENTRANCES, exit: EXITS, emphasis: EMPHASES, path: PATHS, media: MEDIA } satisfies Record<EffectClass, Readonly<Record<string, Effect>>>;

// Which of them an animation is, by the number in the file, and which way it goes.
export function effectOf({ preset }: Pick<TimeNode, 'preset'>): { readonly key: string; readonly effect: Effect; readonly direction?: string } | undefined {
  const own = (Object.keys(CLASSES) as EffectClass[]).find((one) => CLASSES[one] === preset?.class), found = own && Object.entries<Effect>(EFFECTS[own]).find(([, { id }]) => id === preset!.id);
  if (!found) return undefined;
  const [key, effect] = found, direction = Object.entries(effect.ways ?? {}).find(([, { subtype }]) => subtype === (preset!.subtype ?? 0))?.[0];
  return { key, effect, ...(direction && { direction }) };
}

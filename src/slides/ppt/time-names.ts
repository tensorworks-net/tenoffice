// The records of animations since PowerPoint 2002 (MS-PPT 2.8.4–2.8.82) and what the numbers in them mean, for reading
// and for writing.
import type { TimeNode } from '../model.ts';

// Those with an element of PresentationML of the same meaning are in its order.
export const TM = {
  Conditions: 0xf125, Node: 0xf127, Condition: 0xf128, Modifier: 0xf129, Behavior: 0xf12a,
  Animate: 0xf12b, Color: 0xf12c, Effect: 0xf12d, Motion: 0xf12e, Rotation: 0xf12f, Scale: 0xf130, Set: 0xf131, Command: 0xf132,
  BehaviorAtom: 0xf133, AnimateAtom: 0xf134, ColorAtom: 0xf135, EffectAtom: 0xf136, MotionAtom: 0xf137, RotationAtom: 0xf138, ScaleAtom: 0xf139, SetAtom: 0xf13a, CommandAtom: 0xf13b,
  Target: 0xf13c, Properties: 0xf13d, Names: 0xf13e, Keyframes: 0xf13f, Iterate: 0xf140, Sequence: 0xf141, Variant: 0xf142, Keyframe: 0xf143, Tree: 0xf144, Follower: 0xf145,
} as const;

export const KIND = { parallel: 0, sequence: 1, behavior: 3, media: 4 } as const;

export type Behavior = Exclude<TimeNode['type'], 'parallel' | 'sequence' | 'exclusive' | 'audio' | 'video'>;
export const BEHAVIORS: Readonly<Record<Behavior, readonly [container: number, atom: number]>> = {
  animate: [TM.Animate, TM.AnimateAtom], color: [TM.Color, TM.ColorAtom], effect: [TM.Effect, TM.EffectAtom], motion: [TM.Motion, TM.MotionAtom],
  rotate: [TM.Rotation, TM.RotationAtom], scale: [TM.Scale, TM.ScaleAtom], set: [TM.Set, TM.SetAtom], command: [TM.Command, TM.CommandAtom],
};

// When a list of conditions counts: the instance of its records.
export const WHEN = { start: 1, end: 2, next: 3, previous: 4, endSync: 5 } as const;
export const EVENTS = [
  undefined, 'onBegin', 'onEnd', 'begin', 'end', 'onClick', 'onDblClick', 'onMouseOver', 'onMouseOut', 'onNext', 'onPrev', 'onStopAudio',
] as const;
export const OF = { nothing: 0, target: 1, node: 2, children: 3 } as const;
export const CHILDREN = ['first', 'last', 'all'] as const;

export const FILLS = [undefined, 'remove', 'transition', 'hold', 'remove'] as const;
export const RESTARTS = ['never', 'always', 'whenNotActive', 'never'] as const;
export const MODIFIER = { repeat: 0, repeatDuration: 1, speed: 2, accelerate: 3, decelerate: 4, autoReverse: 5 } as const;

// Properties of a node, which are variants with these instances.
export const OF_NODE = {
  hidden: 2, follows: 5, followerType: 6, preset: 9, presetSubtype: 10, presetClass: 11, afterEffect: 13, slides: 15, timeFilter: 16, eventFilter: 17, hideWhenStopped: 18, group: 19,
  nodeType: 20, placeholder: 21, volume: 22, muted: 23, fullScreen: 26,
} as const;
export const FOLLOWS = ['sameClick', 'lastClick', 'nextClick'] as const;
export const CLASSES = [undefined, 'entr', 'exit', 'emph', 'path', 'verb', 'mediacall'] as const;
export const NODE_TYPES = [
  undefined, 'clickEffect', 'withEffect', 'afterEffect', 'mainSeq', 'interactiveSeq', 'clickPar', 'withGroup', 'afterGroup', 'tmRoot',
] as const;

// … and of a behavior.
export const OF_BEHAVIOR = { runtime: 2, editRelative: 3, colorSpace: 4, direction: 5, override: 6, angle: 7, centerX: 8, centerY: 9, points: 10 } as const;
export const ADDITIVE = ['base', 'sum', 'repl', 'mult', 'none'] as const;
export const STEPS = ['discrete', 'linear', 'formula'] as const;
export const VALUE_TYPES = ['string', 'number', 'color'] as const;
export const COMMANDS = ['event', 'call', 'verb'] as const;
export const ITERATES = ['element', 'word', 'letter'] as const;

// What a target is (TimeVisualElementEnum), if it is not all of a shape.
export const TARGET = { shape: 0, slide: 1, text: 2, audio: 3, video: 4, chart: 5, background: 6, allText: 8 } as const;
export const OF_SHAPE = 1, OF_SOUND = 2;
export const CHART_STEPS = [undefined, 'series', 'category', 'ptInSeries', 'ptInCategory'] as const;

export const TEXT_BUILDS = ['allAtOnce', 'p', 'cust', 'whole'] as const;
export const CHART_BUILDS = ['allAtOnce', 'series', 'category', 'seriesEl', 'categoryEl', 'cust'] as const;
export const DIAGRAM_BUILDS = [
  'whole', 'depthByNode', 'depthByBranch', 'breadthByNode', 'breadthByLvl', 'cw', 'cwIn', 'cwOut', 'ccw', 'ccwIn', 'ccwOut', 'inByRing', 'outByRing', 'up', 'down', 'allAtOnce', 'cust',
] as const;

// A place in one of these tables, or what stands for no value there.
export const numberOf = <T>(table: readonly T[], value: T | undefined, otherwise = 0): number => {
  const at = value === undefined ? -1 : table.indexOf(value);
  return at < 0 ? otherwise : at;
};

// Entrances, and exits, which are the same backwards. Each as PowerPoint writes it, in the seconds that it takes there.
import { entryOf } from '../../../core/entries.ts';
import type { TimeNode } from '../../model.ts';
import type { Effect, Way } from '../effect.ts';
import { animate, appearing, asItIs, change, discrete, flashing, formula, inWays, lasting, leaving, mask, scale, set } from './parts.ts';

interface Passing {
  readonly id: number;
  readonly names: readonly [entrance: string, exit: string];
  readonly duration: number;
  readonly parts?: readonly TimeNode[];    // what is said of no time takes all of it
  readonly ways?: Readonly<Record<string, Way>>;
  readonly pieces?: Effect['pieces'];
  readonly entrance?: readonly TimeNode[]; // for one that does not only come and stay
  readonly out?: Readonly<Record<string, readonly [name: string, subtype: number]>>; // what comes in from the middle goes out to it: the ways as they are called then
}

// ---- directions ----

const LINES = { horizontal: { subtype: 10, says: { way: 'horizontal' } }, vertical: { subtype: 5, says: { way: 'vertical' } } };
const IN_OUT = { in: { subtype: 16, says: { way: 'in' } }, out: { subtype: 32, says: { way: 'out' } } };
const SIDES = {
  bottom: { subtype: 4, says: { x: '#ppt_x', y: '1+#ppt_h/2' } }, left: { subtype: 8, says: { x: '0-#ppt_w/2', y: '#ppt_y' } }, right: { subtype: 2, says: { x: '1+#ppt_w/2', y: '#ppt_y' } }, top: { subtype: 1, says: { x: '#ppt_x', y: '0-#ppt_h/2' } },
  bottomLeft: { subtype: 12, says: { x: '0-#ppt_w/2', y: '1+#ppt_h/2' } }, bottomRight: { subtype: 6, says: { x: '1+#ppt_w/2', y: '1+#ppt_h/2' } },
  topLeft: { subtype: 9, says: { x: '0-#ppt_w/2', y: '0-#ppt_h/2' } }, topRight: { subtype: 3, says: { x: '1+#ppt_w/2', y: '0-#ppt_h/2' } },
};

const OUT_AGAIN: Passing['out'] = { in: ['out', 32], inFromCenter: ['outToCenter', 544], inSlightly: ['outSlightly', 288], out: ['in', 16], outSlightly: ['inSlightly', 272], outFromBottom: ['inToBottom', 20] };

// ---- parts that many have ----

const X = '#ppt_x', Y = '#ppt_y', W = '#ppt_w', H = '#ppt_h', letters = (share: number): Effect['pieces'] => ({ by: 'letter', delay: { share } });
const x = (from: string, to = X, more = {}): TimeNode => animate('ppt_x', from, to, more), y = (from: string, to = Y, more = {}): TimeNode => animate('ppt_y', from, to, more);
const wide = (from: string | number, to: string | number = W, more = {}): TimeNode => animate('ppt_w', from, to, more), high = (from: string | number, to: string | number = H, more = {}): TimeNode => animate('ppt_h', from, to, more);
// By way of a third value, at half the time.
const via = (attribute: string, from: string, middle: string, to: string): TimeNode => ({ ...animate(attribute, from, to), keyframes: [{ at: 0, value: from }, { at: 0.5, value: middle }, { at: 1, value: to }] });
const turn = (from: number, to = 0, more = {}): TimeNode => animate('style.rotation', from, to, more), fade = (more = {}): TimeNode => mask('fade', more);
const BRAKING = { at: 0.6, duration: 0.2, autoReverse: true, decelerate: 1 };
const FLYING = [x('{x}'), y('{y}')], DECELERATE = { decelerate: 1 }, ACCELERATE = { accelerate: 1 };

// Down to the ground three times, each time less, and flattened by it.
const FALLING = { timeFilter: '0.0,0.0; 0.25,0.07; 0.50,0.2; 0.75,0.467; 1.0,1.0', fill: undefined }, LEAPING = { timeFilter: '0, 0; 0.125,0.2665; 0.25,0.4; 0.375,0.465; 0.5,0.5;  0.625,0.535; 0.75,0.6; 0.875,0.7335; 1,1', fill: undefined };
const hit = (height: number, at: number): TimeNode[] => [scale(1, [1, height], { at, duration: 0.026 }), scale([1, height], 1, { at: at + 0.026, duration: 0.166, decelerate: 0.5 })];
const BOUNCE = [
  mask('wipe(down)', { duration: 0.58 }), x('#ppt_x-0.25', X, { duration: 1.822, timeFilter: '0,0; 0.14,0.36; 0.43,0.73; 0.71,0.91; 1.0,1.0' }),
  formula('ppt_y', '#ppt_y-sin(pi*$)/3', 0.5, 1, { duration: 0.664, ...FALLING }), formula('ppt_y', '#ppt_y-sin(pi*$)/9', 0, 1, { at: 0.664, duration: 0.664, ...LEAPING }),
  formula('ppt_y', '#ppt_y-sin(pi*$)/27', 0, 1, { at: 1.324, duration: 0.332, ...LEAPING }), formula('ppt_y', '#ppt_y-sin(pi*$)/81', 0, 1, { at: 1.656, duration: 0.164, ...LEAPING }),
  ...hit(0.6, 0.65), ...hit(0.8, 1.312), ...hit(0.9, 1.642), ...hit(0.95, 1.808),
];

const PASSING = {
  // Basic
  appear: { id: 1, names: ['Appear', 'Disappear'], duration: 0.001, parts: [] },
  fly: { id: 2, names: ['Fly In', 'Fly Out'], duration: 0.5, parts: FLYING, ways: SIDES },
  blinds: { id: 3, names: ['Blinds', 'Blinds'], duration: 0.5, parts: [mask('blinds({way})')], ways: LINES },
  box: { id: 4, names: ['Box', 'Box'], duration: 0.5, parts: [mask('box({way})')], ways: IN_OUT },
  checkerboard: { id: 5, names: ['Checkerboard', 'Checkerboard'], duration: 0.5, parts: [mask('checkerboard({way})')], ways: { across: { subtype: 10, says: { way: 'across' } }, down: { subtype: 5, says: { way: 'down' } } } },
  circle: { id: 6, names: ['Circle', 'Circle'], duration: 2, parts: [mask('circle({way})')], ways: IN_OUT },
  crawl: { id: 7, names: ['Crawl In', 'Crawl Out'], duration: 5, parts: FLYING, ways: SIDES },
  diamond: { id: 8, names: ['Diamond', 'Diamond'], duration: 2, parts: [mask('diamond({way})')], ways: IN_OUT },
  dissolve: { id: 9, names: ['Dissolve In', 'Dissolve Out'], duration: 0.5, parts: [mask('dissolve')] },
  fade: { id: 10, names: ['Fade', 'Fade'], duration: 0.5, parts: [fade()] },
  flashOnce: { id: 11, names: ['Flash Once', 'Flash Once'], duration: 0.3, entrance: [flashing] },
  peek: {
    id: 12, names: ['Peek In', 'Peek Out'], duration: 0.5, parts: [mask('slide(from{way})')],
    ways: { bottom: { subtype: 4, says: { way: 'Bottom' } }, left: { subtype: 8, says: { way: 'Left' } }, right: { subtype: 2, says: { way: 'Right' } }, top: { subtype: 1, says: { way: 'Top' } } },
  },
  plus: { id: 13, names: ['Plus', 'Plus'], duration: 2, parts: [mask('plus({way})')], ways: IN_OUT },
  randomBars: { id: 14, names: ['Random Bars', 'Random Bars'], duration: 0.5, parts: [mask('randombar({way})')], ways: LINES },
  split: {
    id: 16, names: ['Split', 'Split'], duration: 0.5, parts: [mask('barn({way})')],
    ways: { verticalIn: { subtype: 21, says: { way: 'inVertical' } }, verticalOut: { subtype: 37, says: { way: 'outVertical' } }, horizontalIn: { subtype: 26, says: { way: 'inHorizontal' } }, horizontalOut: { subtype: 42, says: { way: 'outHorizontal' } } },
  },
  strips: {
    id: 18, names: ['Strips', 'Strips'], duration: 0.5, parts: [mask('strips({way})')],
    ways: { leftDown: { subtype: 12, says: { way: 'downLeft' } }, leftUp: { subtype: 9, says: { way: 'upLeft' } }, rightDown: { subtype: 6, says: { way: 'downRight' } }, rightUp: { subtype: 3, says: { way: 'upRight' } } },
  },
  wedge: { id: 20, names: ['Wedge', 'Wedge'], duration: 2, parts: [mask('wedge')] },
  wheel: { id: 21, names: ['Wheel', 'Wheel'], duration: 2, parts: [mask('wheel({way})')], ways: Object.fromEntries([1, 2, 3, 4, 8].map((spokes) => [String(spokes), { subtype: spokes, says: { way: spokes } }])) },
  wipe: {
    id: 22, names: ['Wipe', 'Wipe'], duration: 0.5, parts: [mask('wipe({way})')],
    ways: { bottom: { subtype: 4, says: { way: 'down' } }, left: { subtype: 8, says: { way: 'left' } }, right: { subtype: 2, says: { way: 'right' } }, top: { subtype: 1, says: { way: 'up' } } },
  },

  // Subtle
  expand: { id: 55, names: ['Expand', 'Contract'], duration: 1, parts: [wide('#ppt_w*0.70'), high(H), fade()] },
  swivel: { id: 45, names: ['Swivel', 'Swivel'], duration: 2, parts: [fade(), formula('ppt_w', '#ppt_w*sin(2.5*pi*$)'), high(H)] },
  zoom: { id: 53, names: ['Zoom', 'Zoom'], duration: 0.5, parts: [wide(0), high(0), fade()], out: { object: ['object', 32], slide: ['slide', 544] }, ways: { object: { subtype: 16 }, slide: { subtype: 528, parts: [wide(0), high(0), fade(), x('0.5'), y('0.5')] } } },

  // Moderate
  basicZoom: {
    id: 23, names: ['Basic Zoom', 'Basic Zoom'], duration: 0.5, parts: [wide(0), high(0)], out: OUT_AGAIN,
    ways: {
      in: { subtype: 16 }, inFromCenter: { subtype: 528, parts: [wide(0), high(0), x('0.5'), y('0.5')] }, inSlightly: { subtype: 272, parts: [wide('2/3*#ppt_w'), high('2/3*#ppt_h')] },
      out: { subtype: 32, parts: [wide('4*#ppt_w'), high('4*#ppt_h')] }, outSlightly: { subtype: 288, parts: [wide('4/3*#ppt_w'), high('4/3*#ppt_h')] },
      outFromBottom: { subtype: 36, parts: [wide('(6*min(max(#ppt_w*#ppt_h,.3),1)-7.4)/-.7*#ppt_w'), high('(6*min(max(#ppt_w*#ppt_h,.3),1)-7.4)/-.7*#ppt_h'), x('0.5'), y('1+(6*min(max(#ppt_w*#ppt_h,.3),1)-7.4)/-.7*#ppt_h/2')] },
    },
  },
  centerRevolve: { id: 43, names: ['Center Revolve', 'Center Revolve'], duration: 1, parts: [fade(), formula('ppt_x', '#ppt_x+cos(pi*$)*(1-$)*(#ppt_x-0.5)*-1'), formula('ppt_y', '#ppt_y+cos(pi*$)*(1-$)*(#ppt_y-0.5)*-1')] },
  compress: { id: 50, names: ['Compress', 'Stretchy'], duration: 1, parts: [wide('#ppt_w+.3'), high(H), fade()] },
  floatUp: { id: 42, names: ['Float Up', 'Float Down'], duration: 1, parts: [fade(), x(X), y('#ppt_y+.1')] },
  floatDown: { id: 47, names: ['Float Down', 'Float Up'], duration: 1, parts: [fade(), x(X), y('#ppt_y-.1')] },
  growTurn: { id: 31, names: ['Grow & Turn', 'Shrink & Turn'], duration: 1, parts: [wide(0), high(0), turn(90), fade()] },
  riseUp: { id: 37, names: ['Rise Up', 'Sink Down'], duration: 1, parts: [fade(), x(X), y('#ppt_y+1', '#ppt_y-.03', { duration: 0.9, ...DECELERATE }), y('#ppt_y-.03', Y, { at: 0.9, duration: 0.1, ...ACCELERATE })] },
  spinner: { id: 49, names: ['Spinner', 'Spinner'], duration: 0.5, parts: [wide(0), high(0), turn(360), fade()] },
  stretch: {
    id: 17, names: ['Stretch', 'Collapse'], duration: 0.5, parts: [wide(0), high(H)],
    ways: {
      across: { subtype: 10 }, bottom: { subtype: 4, parts: [x(X), y('#ppt_y+#ppt_h/2'), wide(W), high(0)] }, left: { subtype: 8, parts: [x('#ppt_x-#ppt_w/2'), y(Y), wide(0), high(H)] },
      right: { subtype: 2, parts: [x('#ppt_x+#ppt_w/2'), y(Y), wide(0), high(H)] }, top: { subtype: 1, parts: [x(X), y('#ppt_y-#ppt_h/2'), wide(W), high(0)] },
    },
  },
  easeIn: { id: 29, names: ['Ease In', 'Ease Out'], duration: 1, parts: [x('#ppt_x-.2'), y(Y), mask('wipe(right)')] },
  descendGlide: { id: 54, names: ['Glide', 'Glide'], duration: 0.5, parts: [wide('#ppt_w*0.05'), high(H), x('#ppt_x-.2'), y(Y), fade()] },
  zip: {
    id: 51, names: ['Zip', 'Zip'], duration: 2,
    parts: [
      fade({ duration: 0.77, ...DECELERATE }), scale(0.1, [2, 4.5], { duration: 0.77, ...DECELERATE }), scale([2, 4.5], 1, { at: 0.77, duration: 1.23, fill: 'hold', ...ACCELERATE }),
      x('0.5', '0.5', { duration: 0.77 }), x('0.5', X, { at: 0.77, duration: 1.23, ...ACCELERATE }), y('#ppt_y+0.4', '#ppt_y+0.4', { duration: 0.77 }), y('#ppt_y+0.4', Y, { at: 0.77, duration: 1.23, ...ACCELERATE }),
    ],
  },

  // Exciting
  basicSwivel: {
    id: 19, names: ['Basic Swivel', 'Basic Swivel'], duration: 5, parts: [formula('ppt_w', '#ppt_w*sin(2.5*pi*$)'), high(H)],
    ways: { horizontal: { subtype: 10 }, vertical: { subtype: 5, parts: [wide(W), formula('ppt_h', '#ppt_h*sin(2.5*pi*$)')] } },
  },
  boomerang: {
    id: 25, names: ['Boomerang', 'Boomerang'], duration: 1,
    parts: [
      turn(-90, 0, { duration: 0.5, decelerate: 0.5 }), wide(W, '#ppt_w*.05', { duration: 0.5, decelerate: 0.5 }), wide('#ppt_w*.05', W, { at: 0.5, duration: 0.5, accelerate: 0.5 }), high(H),
      x('#ppt_x+.4', X, { duration: 0.5, decelerate: 0.5 }), y('#ppt_y-.2', '#ppt_y+.1', { duration: 0.5, decelerate: 0.5 }), y('#ppt_y+.1', Y, { at: 0.5, duration: 0.5, accelerate: 0.5 }), fade({ decelerate: 0.5 }),
    ],
  },
  bounce: { id: 26, names: ['Bounce', 'Bounce'], duration: 2, parts: BOUNCE },
  colorTypewriter: {
    id: 27, names: ['Color Typewriter', 'Color Typewriter'], duration: 0.08, pieces: letters(0.5),
    parts: [...['style.color', 'fillcolor'].map((one) => discrete(one, 'color', [{ at: 0, value: { color: { theme: 'accent2' } } }, { at: 0.5, value: { color: { theme: 'hlink' } } }])), set('fill.type', 'solid')],
  },
  credits: { id: 28, names: ['Credits', 'Credits'], duration: 15, parts: [x(X), y('#ppt_y+1', '#ppt_y-1')] },
  curveUp: { id: 52, names: ['Curve Up', 'Curve Down'], duration: 1, parts: [wide('#ppt_w*2.5'), high(H), via('ppt_x', '#ppt_x-.2', '#ppt_x+.1', X), via('ppt_y', '#ppt_y+1', '#ppt_y+.5', Y), fade()] },
  drop: { id: 38, names: ['Drop', 'Drop'], duration: 0.5, pieces: letters(0.1), parts: [x(X), y('#ppt_y-1', Y, { duration: 0.35, ...ACCELERATE }), turn(-20, 0, { duration: 0.35 }), formula('ppt_y', '#ppt_y-sin(pi*$)/20', 0, 1, { at: 0.35, duration: 0.15 })] },
  flip: { id: 56, names: ['Flip', 'Flip'], duration: 1, pieces: letters(0.1), parts: [formula('ppt_w', '#ppt_w*cos(pi*(1-$)*2)'), turn(90, 0), x('#ppt_x+.2'), y('#ppt_y-.2'), fade()] },
  float: {
    id: 30, names: ['Float', 'Float'], duration: 1,
    parts: [
      fade({ duration: 0.8, ...DECELERATE }), turn(-90, 0, { duration: 0.8, ...DECELERATE }), x('#ppt_x+0.4', '#ppt_x-0.05', { duration: 0.8, ...DECELERATE }), y('#ppt_y-0.4', '#ppt_y+0.1', { duration: 0.8, ...DECELERATE }),
      x('#ppt_x-0.05', X, { at: 0.8, duration: 0.2, ...ACCELERATE }), y('#ppt_y+0.1', Y, { at: 0.8, duration: 0.2, ...ACCELERATE }),
    ],
  },
  fold: { id: 58, names: ['Fold', 'Fold'], duration: 1, parts: [wide('#ppt_w*2.5'), high('#ppt_h*0.01'), x(X), y('#ppt_h+1'), fade()] },
  lightSpeed: {
    id: 34, names: ['Light Speed', 'Light Speed'], duration: 1,
    parts: [
      change('ppt_x', { from: '(-#ppt_w/2)', to: '(#ppt_x)', duration: 0.6 }), change('xshear', { from: '0', to: '-1.0', ...BRAKING, decelerate: 0.5 }),
      scale(1, [0.8, 1], { ...BRAKING, fill: 'hold' }), change('ppt_x', { by: '(#ppt_h/3+#ppt_w*0.1)', additive: 'sum', ...BRAKING }),
    ],
  },
  pinwheel: { id: 35, names: ['Pinwheel', 'Pinwheel'], duration: 2, parts: [fade(), turn(720), high(0), wide(0)] },
  sling: { id: 48, names: ['Sling', 'Sling'], duration: 1, parts: [fade({ duration: 0.2 }), wide('#ppt_w*2.5', W, { decelerate: 0.5 }), high('#ppt_h*.01', H, { decelerate: 0.5 }), x('#ppt_x-.4', '#ppt_x+.05', { duration: 0.5, decelerate: 0.5 }), x('#ppt_x+.05', X, { at: 0.5, duration: 0.5, accelerate: 0.5 }), y('#ppt_y+.3', Y, { decelerate: 0.5 })] },
  spiral: {
    id: 15, names: ['Spiral In', 'Spiral Out'], duration: 1,
    parts: [wide(0), high(0), formula('ppt_x', '#ppt_x+(cos(-2*pi*(1-$))*-#ppt_x-sin(-2*pi*(1-$))*(1-#ppt_y))*(1-$)'), formula('ppt_y', '#ppt_y+(sin(-2*pi*(1-$))*-#ppt_x+cos(-2*pi*(1-$))*(1-#ppt_y))*(1-$)')],
  },
  thread: { id: 39, names: ['Thread', 'Thread'], duration: 0.5, parts: [via('ppt_h', '#ppt_h/20', '#ppt_h/20', H), via('ppt_w', '#ppt_w+.3', '#ppt_w+.3', W), via('ppt_x', '#ppt_x-.3', X, X), y(Y)] },
  unfold: { id: 40, names: ['Unfold', 'Unfold'], duration: 0.5, parts: [fade(), x('#ppt_x-.1'), y(Y)] },
  whip: { id: 41, names: ['Whip', 'Whip'], duration: 0.5, pieces: letters(0.1), parts: [via('ppt_x', X, '#ppt_x+.1', X), y(Y), via('ppt_h', '#ppt_h/10', '#ppt_h+.01', H), via('ppt_w', '#ppt_w/10', '#ppt_w+.01', W), fade({ timeFilter: '0,0; .5, 1; 1, 1' })] },
} satisfies Record<string, Passing>;

export type PassingName = keyof typeof PASSING;
const made = (isExit: boolean) => Object.fromEntries((Object.entries(PASSING) as [PassingName, Passing][]).map(([key, { id, names, duration, parts = [], ways, pieces, entrance, out }]): [string, Effect] => {
  const whole = (all: readonly TimeNode[]): TimeNode[] => { const timed = lasting(duration, all); return isExit ? leaving(duration, timed) : [appearing, ...timed]; };
  const inEach = ways && Object.fromEntries(Object.entries(ways).map(([way, { subtype, says, parts: own }]): [string, Way] => {
    const [name, number] = (isExit && out && entryOf(out, way)) || [way, subtype];
    return [name, { subtype: number, ...(says && { says: isExit ? Object.fromEntries(Object.entries(says).map(([word, value]) => [word, asItIs(value)])) : says }), ...(own && { parts: whole(own) }) }];
  }));
  return [key, { class: isExit ? 'exit' : 'entrance', id, name: names[isExit ? 1 : 0], duration, parts: !isExit && entrance ? lasting(duration, entrance) : whole(parts), ...inWays(duration, inEach), ...(pieces && { pieces }) }];
})) as Record<PassingName, Effect>;

export const ENTRANCES = made(false);
export const EXITS = made(true);

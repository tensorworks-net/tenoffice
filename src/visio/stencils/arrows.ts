// Block arrows. The yellow handle of most of them says how long the head is, and how thick the shaft.
import { shape, span, stencil, type Extras, type Size } from './build.ts';

const LYING: Size = [96, 48], STANDING: Size = [48, 96], EVEN: Size = [72, 72];
const head = (x: string, y: string): Extras => ({ controls: { Head: [x, y, 'How long the head is, and how thick the shaft'] } });
const point: Extras = { controls: { Point: ['Width-MIN(Height*0.4,Width*0.5)', 'GUARD(Height)', 'How far the point goes'] } };
const [X, Y, FAR_X, FAR_Y] = ['{Controls.Head}', '{Controls.Head.Y}', '{Width-Controls.Head}', '{Height-Controls.Head.Y}'];

// A piece of a ring from one angle to another, clockwise from the top, with a head at its end.
function around(from: number, to: number, outer = 34, inner = 22, middle = 36, flare = 6, long = 24): string {
  const spot = (r: number, degrees: number): string => { const a = degrees * Math.PI / 180; return `${(middle + r * Math.sin(a)).toFixed(2)} ${(middle - r * Math.cos(a)).toFixed(2)}`; }, neck = to - long, large = neck - from > 180 ? 1 : 0;
  return `M${spot(outer, from)}A${outer} ${outer} 0 ${large} 1 ${spot(outer, neck)}L${spot(outer + flare, neck)}L${spot((outer + inner) / 2, to)}L${spot(inner - flare, neck)}L${spot(inner, neck)}A${inner} ${inner} 0 ${large} 0 ${spot(inner, from)}Z`;
}
const cycle = (count: number): string => Array.from({ length: count }, (_, i) => around(360 * i / count + 4, 360 * (i + 1) / count - 3, 30, 19, 36, 5, count > 3 ? 26 : 30)).join('');

export default stencil('arrows', [
  shape('Right arrow', 'block arrow,next,forward,arrow', LYING, `M0 ${FAR_Y}L${X} ${FAR_Y}L${X} 0L96 24L${X} 48L${X} ${Y}L0 ${Y}Z`, { ...head('Width-MIN(Height*0.5,Width*0.7)', 'Height*0.25'), at: [0, 12, 84, 24] }),
  shape('Left arrow', 'block arrow,back,previous,arrow', LYING, `M96 ${FAR_Y}L${X} ${FAR_Y}L${X} 0L0 24L${X} 48L${X} ${Y}L96 ${Y}Z`, { ...head('MIN(Height*0.5,Width*0.7)', 'Height*0.25'), at: [12, 12, 84, 24] }),
  shape('Up arrow', 'block arrow,increase,arrow', STANDING, `M${X} 96L${X} ${Y}L0 ${Y}L24 0L48 ${Y}L${FAR_X} ${Y}L${FAR_X} 96Z`, { ...head('Width*0.25', 'Height-MIN(Width*0.5,Height*0.7)'), at: [8, 24, 32, 70] }),
  shape('Down arrow', 'block arrow,decrease,arrow', STANDING, `M${X} 0L${X} ${Y}L0 ${Y}L24 96L48 ${Y}L${FAR_X} ${Y}L${FAR_X} 0Z`, { ...head('Width*0.25', 'MIN(Width*0.5,Height*0.7)'), at: [8, 2, 32, 70] }),
  shape('Left and right arrow', 'double arrow,both ways,exchange,arrow', LYING, `M${X} ${FAR_Y}L${FAR_X} ${FAR_Y}L${FAR_X} 0L96 24L${FAR_X} 48L${FAR_X} ${Y}L${X} ${Y}L${X} 48L0 24L${X} 0Z`, { ...head('MIN(Height*0.5,Width*0.4)', 'Height*0.25'), at: [14, 12, 68, 24] }),
  shape('Up and down arrow', 'double arrow,both ways,arrow', STANDING, `M${X} ${Y}L${X} ${FAR_Y}L0 ${FAR_Y}L24 0L48 ${FAR_Y}L${FAR_X} ${FAR_Y}L${FAR_X} ${Y}L48 ${Y}L24 96L0 ${Y}Z`, { ...head('Width*0.25', 'MIN(Width*0.5,Height*0.4)'), at: [8, 20, 32, 56] }),
  shape('Four-way arrow', 'quad arrow,move,all directions,arrow', EVEN, 'M36 0L48 14H42V30H58V24L72 36L58 48V42H42V58H48L36 72L24 58H30V42H14V48L0 36L14 24V30H30V14H24Z', { at: 'below' }),
  shape('Three-way arrow', 'left right up,split,arrow', [72, 48], 'M36 0L48 14H42V30H58V24L72 36L58 48V42H14V48L0 36L14 24V30H30V14H24Z', { at: 'below' }),
  shape('Corner arrow', 'left up,two ways,arrow', [68, 68], 'M0 52L16 36V46H46V16H36L52 0L68 16H58V58H16V68Z', { at: 'below' }),
  shape('Bent arrow', 'turn right,corner,arrow', EVEN, 'M0 72V34A20 20 0 0 1 20 14H48V0L72 21L48 42V28H20A6 6 0 0 0 14 34V72Z', { at: 'below' }),
  shape('U-turn arrow', 'return,back,reverse,arrow', [64, 72], 'M0 72V27A27 27 0 0 1 54 27V46H64L47 68L30 46H40V27A13 13 0 0 0 14 27V72Z', { at: 'below' }),
  shape('Curved arrow', 'swoosh,over,arrow', [84, 60], 'M0 60C4 26 28 10 58 10V0L84 18L58 36V26C34 26 14 36 0 60Z', { at: 'below' }),
  shape('Circular arrow', 'repeat,redo,loop,refresh,arrow', EVEN, around(20, 330), { square: true, at: [18, 24, 36, 24], points: '' }),
  shape('Two-arrow cycle', 'refresh,sync,exchange,loop,arrow', EVEN, cycle(2), { square: true, at: [18, 24, 36, 24], points: '' }),
  shape('Three-arrow cycle', 'recycle,loop,continuous,arrow', EVEN, cycle(3), { square: true, at: [18, 24, 36, 24], points: '' }),
  shape('Four-arrow cycle', 'loop,continuous,plan do check act,arrow', EVEN, cycle(4), { square: true, at: [18, 24, 36, 24], points: '' }),
  shape('Chevron', 'process,step,stage,arrow', [96, 48], 'M0 0H{Controls.Point}L96 24L{Controls.Point} 48H0L{Width-Controls.Point} 24Z', { ...point, at: [18, 0, 60, 48], points: '48 0,96 24,48 48,{Width-Controls.Point} 24' }),
  shape('Process arrow', 'pentagon,first step,stage,arrow', [96, 48], 'M0 0H{Controls.Point}L96 24L{Controls.Point} 48H0Z', { ...point, at: [0, 0, 80, 48] }),
  shape('Notched arrow', 'block arrow,arrow', LYING, `M0 ${FAR_Y}L${X} ${FAR_Y}L${X} 0L96 24L${X} 48L${X} ${Y}L0 ${Y}L{(Height*0.5-Controls.Head.Y)*0.8} 24Z`, { ...head('Width-MIN(Height*0.5,Width*0.7)', 'Height*0.25'), at: [8, 12, 76, 24] }),
  shape('Striped arrow', 'speed,fast,motion,arrow', LYING, 'M0 12H4V36H0ZM8 12H16V36H8ZM20 12H70V0L96 24L70 48V36H20Z', { at: [20, 12, 64, 24], keep: [20, 0, 26, 0] }),
  shape('Splitting arrow', 'fork,branch,one to two,arrow', [84, 72], 'M0 29H20C40 29 34 11 56 11V0L84 17L56 34V23C46 23 44 36 34 36C44 36 46 49 56 49V38L84 55L56 72V61C34 61 40 43 20 43H0Z', { at: 'below' }),
  shape('Joining arrow', 'merge,two to one,arrow', [84, 72], 'M0 4H12C34 4 30 29 54 29V18L84 36L54 54V43C30 43 34 68 12 68H0V54H10C22 54 22 36 32 36C22 36 22 18 10 18H0Z', { at: 'below' }),
  shape('Box with arrow to the right', 'callout,arrow box,step', [96, 60], 'M0 0H66V24H76V16L96 30L76 44V36H66V60H0Z', { keep: [0, 0, 30, 0], at: [0, 0, 66, 60] }),
  shape('Box with arrow to the left', 'callout,arrow box,step', [96, 60], 'M96 0H30V24H20V16L0 30L20 44V36H30V60H96Z', { keep: [30, 0, 0, 0], at: [30, 0, 66, 60] }),
  shape('Box with arrow up', 'callout,arrow box,step', [84, 72], 'M0 72V30H36V20H28L42 0L56 20H48V30H84V72Z', { keep: [0, 30, 0, 0], at: [0, 30, 84, 42] }),
  shape('Box with arrow down', 'callout,arrow box,step', [84, 72], 'M0 0V42H36V52H28L42 72L56 52H48V42H84V0Z', { keep: [0, 0, 0, 30], at: [0, 0, 84, 42] }),
  shape('Rising arrow', 'growth,trend,up,increase,profit,arrow', [84, 60], 'M0 48L26 22L42 36L64 13L56 5L84 0L79 28L71 20L42 50L26 36L8 56Z', { at: 'below', points: '' }),
  shape('Falling arrow', 'decline,trend,down,decrease,loss,arrow', [84, 60], 'M0 12L26 38L42 24L64 47L56 55L84 60L79 32L71 40L42 10L26 24L8 4Z', { at: 'below', points: '' }),
  span('Long arrow', 'flexible,line,drawn as long as needed,arrow', [96, 24], 'M0 7H76V0L96 12L76 24V17H0Z', { keep: [0, 0, 20, 0], at: [0, 6, 84, 12], size: 8 }),
  span('Long double arrow', 'flexible,line,both ways,arrow', [96, 24], 'M20 7H76V0L96 12L76 24V17H20V24L0 12L20 0Z', { keep: [20, 0, 20, 0], at: [14, 6, 68, 12], size: 8 }),
]);

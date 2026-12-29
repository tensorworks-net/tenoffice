// Plain shapes, for whatever they are to mean.
import { shape, stencil, type Extras } from './build.ts';

const N = Math.PI * 2;
const spots = (count: number, at: (i: number) => number, [w, h]: readonly [number, number]): string => `M${Array.from({ length: count }, (_, i) => { const turn = N * i / count - N / 4, r = at(i) / 2; return `${(w / 2 + Math.cos(turn) * r * w).toFixed(2)} ${(h / 2 + Math.sin(turn) * r * h).toFixed(2)}`; }).join('L')}Z`;
// As large as the box, though most of them do not fill it by themselves.
function filling(path: string, w: number, h: number): string {
  const all = path.slice(1, -1).split('L').map((one) => one.split(' ').map(Number) as [number, number]), xs = all.map(([x]) => x), ys = all.map(([, y]) => y), left = Math.min(...xs), top = Math.min(...ys), wide = Math.max(...xs) - left, high = Math.max(...ys) - top;
  return `M${all.map(([x, y]) => `${((x - left) / wide * w).toFixed(2)} ${((y - top) / high * h).toFixed(2)}`).join('L')}Z`;
}
const polygon = (count: number, w = 72, h = 72): string => filling(spots(count, () => 1, [w, h]), w, h);
const star = (count: number, inner: number): string => filling(spots(count * 2, (i) => (i % 2 ? inner : 1), [72, 72]), 72, 72);
const inStar: Extras = { at: [18, 20, 36, 34], points: '' };

const SIZE = [96, 60] as const, EVEN = [72, 72] as const, C = 12; // C: how much of a corner is cut or round
const corners: Extras = { keep: [C, C, C, C] };

export default stencil('basic', [
  shape('Rectangle', 'box,square,basic', SIZE, 'B0 0 96 60'),
  shape('Rounded rectangle', 'box,round corners,basic', SIZE, 'B0 0 96 60', { cells: { Rounding: '=MAX(0,MIN(Controls.Round,Width/2,Height/2))' }, controls: { Round: ['0.12', 'GUARD(Height)', 'How round the corners are'] } }),
  shape('Square', 'box,equal sides,basic', EVEN, 'B0 0 72 72', { square: true }),
  shape('Ellipse', 'oval,round,basic', SIZE, 'O48 30 48 30', { at: [12, 8, 72, 44], points: '48 0,82 8.8,96 30,82 51.2,48 60,14 51.2,0 30,14 8.8' }),
  shape('Circle', 'round,dot,basic', EVEN, 'O36 36 36', { square: true, at: [9, 9, 54, 54], points: '36 0,61.5 10.5,72 36,61.5 61.5,36 72,10.5 61.5,0 36,10.5 10.5' }),
  shape('Triangle', 'three sides,up,basic', [72, 64], 'M36 0L72 64H0Z', { at: [16, 30, 40, 32], points: '36 0,54 32,72 64,36 64,0 64,18 32' }),
  shape('Right triangle', 'three sides,corner,basic', [72, 64], 'M0 0L72 64H0Z', { at: [2, 32, 40, 30], points: '0 0,36 32,72 64,36 64,0 64,0 32' }),
  shape('Diamond', 'rhombus,four sides,basic', [84, 64], 'M42 0L84 32L42 64L0 32Z', { at: [18, 14, 48, 36] }),
  shape('Pentagon', 'five sides,polygon,basic', EVEN, polygon(5), { at: [10, 18, 52, 48], points: '36 0,72 27.5,58.2 72,13.8 72,0 27.5' }),
  shape('Hexagon', 'six sides,polygon,basic', [84, 72], 'M21 0H63L84 36L63 72H21L0 36Z', { at: [12, 8, 60, 56], points: '21 0,63 0,84 36,63 72,21 72,0 36' }),
  shape('Heptagon', 'seven sides,polygon,basic', EVEN, polygon(7), { at: [10, 12, 52, 52] }),
  shape('Octagon', 'eight sides,polygon,stop,basic', EVEN, 'M21 0H51L72 21V51L51 72H21L0 51V21Z', { at: [8, 8, 56, 56] }),
  shape('Decagon', 'ten sides,polygon,basic', EVEN, polygon(10), { at: [8, 10, 56, 52] }),
  shape('Parallelogram', 'slanted,skewed,four sides,basic', SIZE, 'M{Controls.Slant} 0H96L{Width-Controls.Slant} 60H0Z', { at: [14, 4, 68, 52], points: '48 0,{Width-Controls.Slant*0.5} 30,48 60,{Controls.Slant*0.5} 30', controls: { Slant: ['Width*0.2', 'GUARD(Height)', 'How far it leans'] } }),
  shape('Trapezoid', 'trapezium,four sides,basic', SIZE, 'M{Controls.Slant} 0H{Width-Controls.Slant}L96 60H0Z', { at: [14, 4, 68, 54], points: '48 0,{Width-Controls.Slant*0.5} 30,48 60,{Controls.Slant*0.5} 30', controls: { Slant: ['Width*0.2', 'GUARD(Height)', 'How far the sides lean'] } }),
  shape('Cross', 'plus,add,medical,basic', EVEN, 'M24 0H48V24H72V48H48V72H24V48H0V24H24Z', { at: [6, 24, 60, 24] }),
  shape('Four-point star', 'star,sparkle,basic', EVEN, star(4, 0.4), { ...inStar, at: [22, 22, 28, 28] }),
  shape('Star', 'five points,favorite,rating,basic', EVEN, star(5, 0.382), inStar),
  shape('Six-point star', 'star,six points,basic', EVEN, star(6, 0.58), inStar),
  shape('Eight-point star', 'star,eight points,basic', EVEN, star(8, 0.7), inStar),
  shape('Seal', 'star,burst,badge,sixteen points,basic', EVEN, star(16, 0.84), inStar),
  shape('Explosion', 'burst,bang,announcement,basic', [96, 72], 'M50 16L64 2L63 17L84 8L75 22L96 26L79 35L92 49L73 45L74 62L58 49L48 72L41 51L24 63L27 47L4 54L18 38L0 30L19 26L8 9L31 19L36 5Z', { at: [22, 20, 50, 30], points: '' }),
  shape('Ring', 'donut,circle,hole,basic', EVEN, 'O36 36 36M54 36A18 18 0 1 0 18 36A18 18 0 1 0 54 36Z', { square: true, at: 'below' }),
  shape('Half circle', 'semicircle,dome,basic', [72, 36], 'M0 36A36 36 0 0 1 72 36Z', { at: [12, 10, 48, 26], points: '36 0,72 36,36 36,0 36' }),
  shape('Quarter circle', 'pie,sector,quadrant,basic', EVEN, 'M0 0A72 72 0 0 1 72 72H0Z', { square: true, at: [4, 24, 48, 46], points: '0 0,50.9 21.1,72 72,0 72' }),
  shape('Pie', 'sector,three quarters,circle,basic', EVEN, 'M36 0A36 36 0 1 0 72 36H36Z', { square: true, at: [6, 34, 48, 26], points: '36 0,72 36,36 72,0 36' }),
  shape('Chord', 'circle,cut,segment,basic', EVEN, 'M61.5 10.5A36 36 0 1 0 61.5 61.5Z', { square: true, at: [8, 12, 50, 48], points: '36 0,61.5 36,36 72,0 36' }),
  shape('Teardrop', 'drop,water,pin,basic', EVEN, 'M36 0H72V36A36 36 0 1 1 36 0Z', { square: true, at: [10, 10, 52, 52] }),
  shape('Cylinder', 'can,drum,database,basic', [60, 72], ['M0 9A30 9 0 0 1 60 9V63A30 9 0 0 1 0 63Z', '-M0 9A30 9 0 0 0 60 9'], { keep: [0, 18, 0, 9], at: [0, 18, 60, 50] }),
  shape('Cube', 'box,block,three dimensions,basic', EVEN, ['M0 16L16 0H72V56L56 72H0Z', '-M0 16H56V72M56 16L72 0'], { keep: [0, 16, 16, 0], at: [0, 16, 56, 56], points: '44 0,72 28,28 72,0 44', round: 0 }),
  shape('Frame', 'border,picture,hole,basic', SIZE, 'B0 0 96 60B10 10 76 40', { keep: [10, 10, 10, 10], at: [10, 10, 76, 40] }),
  shape('L shape', 'corner,angle,basic', EVEN, 'M0 0H28V44H72V72H0Z', { at: [0, 44, 72, 28], points: '14 0,72 58,36 72,0 36' }),
  shape('Diagonal stripe', 'band,ribbon,corner,basic', EVEN, 'M36 0H72L0 72V36Z', { points: '54 0,36 36,0 54' , at: 'below' }),
  shape('Cut corner', 'snip,one corner,card,basic', SIZE, `M0 0H${96 - C}L96 ${C}V60H0Z`, corners),
  shape('Cut top corners', 'snip,two corners,basic', SIZE, `M${C} 0H${96 - C}L96 ${C}V60H0V${C}Z`, corners),
  shape('Cut opposite corners', 'snip,diagonal,basic', SIZE, `M0 0H${96 - C}L96 ${C}V60H${C}L0 ${60 - C}Z`, corners),
  shape('Round corner', 'one corner,tab,basic', SIZE, `M0 0H${96 - C}A${C} ${C} 0 0 1 96 ${C}V60H0Z`, corners),
  shape('Round top corners', 'two corners,tab,basic', SIZE, `M${C} 0H${96 - C}A${C} ${C} 0 0 1 96 ${C}V60H0V${C}A${C} ${C} 0 0 1 ${C} 0Z`, corners),
  shape('Round opposite corners', 'diagonal,leaf,basic', SIZE, `M${C} 0H96V${60 - C}A${C} ${C} 0 0 1 ${96 - C} 60H0V${C}A${C} ${C} 0 0 1 ${C} 0Z`, corners),
  shape('Plaque', 'ticket,sign,inward corners,basic', SIZE, `M${C} 0H${96 - C}A${C} ${C} 0 0 0 96 ${C}V${60 - C}A${C} ${C} 0 0 0 ${96 - C} 60H${C}A${C} ${C} 0 0 0 0 ${60 - C}V${C}A${C} ${C} 0 0 0 ${C} 0Z`, corners),
  shape('Folded corner', 'note,page,document,basic', SIZE, [`M0 0H96V${60 - C}L${96 - C} 60H0Z`, `-M96 ${60 - C}H${96 - C}V60`], { ...corners, at: [0, 0, 96, 50], round: 0 }),
  shape('Wave', 'flag,banner,basic', SIZE, 'M0 8Q24 -8 48 8Q72 24 96 8V52Q72 68 48 52Q24 36 0 52Z', { at: [0, 14, 96, 32], points: '48 8,96 30,48 52,0 30' }),
  shape('Heart', 'love,like,favorite,health,basic', [72, 66], 'M36 66C22 53 0 40 0 20C0 8 9 0 19 0C27 0 33 4 36 11C39 4 45 0 53 0C63 0 72 8 72 20C72 40 50 53 36 66Z', { square: true, at: [12, 12, 48, 30], points: '36 11,72 20,36 66,0 20' }),
  shape('Lightning bolt', 'flash,power,electric,basic', [56, 72], 'M32 0L6 40H25L14 72L50 28H31L46 0Z', { square: true, at: 'below', points: '39 0,14 72' }),
  shape('Moon', 'crescent,night,basic', [48, 72], 'M48 0A36 36 0 1 0 48 72A44 44 0 0 1 48 0Z', { square: true, at: 'below', points: '48 0,48 72,0 36' }),
  shape('Sun', 'day,light,weather,bright,basic', EVEN, ['O36 36 17', `${Array.from({ length: 8 }, (_, i) => { const turn = N * i / 8, wide = 0.16, spot = (r: number, a: number): string => `${(36 + r * Math.cos(turn + a)).toFixed(2)} ${(36 + r * Math.sin(turn + a)).toFixed(2)}`; return `M${spot(36, 0)}L${spot(23.5, wide * 1.6)}L${spot(23.5, -wide * 1.6)}Z`; }).join('')}`], { square: true, at: [21, 21, 30, 30] }),
  shape('Cloud', 'weather,internet,thought,basic', [96, 64], 'M24 60A19 19 0 0 1 12 27A18 18 0 0 1 30 12A23 23 0 0 1 69 13A17 17 0 0 1 85 31A15.5 15.5 0 0 1 80 60Z', { at: [16, 20, 66, 34], points: '48 2,95 45,48 60,5 44' }),
  shape('Gear', 'cog,settings,machine,process,basic', EVEN, `${cog(8, 36, 27)}M48 36A12 12 0 1 0 24 36A12 12 0 1 0 48 36Z`, { square: true, at: 'below' }),
  shape('Bracket pair', 'parentheses,group,basic', SIZE, [`-M${C} 0A${C} ${C} 0 0 0 0 ${C}V${60 - C}A${C} ${C} 0 0 0 ${C} 60`, `-M${96 - C} 0A${C} ${C} 0 0 1 96 ${C}V${60 - C}A${C} ${C} 0 0 1 ${96 - C} 60`], { ...corners, fill: 'none' }),
  shape('Brace pair', 'curly brackets,group,basic', SIZE, ['-M12 0Q6 0 6 6V24Q6 30 0 30Q6 30 6 36V54Q6 60 12 60', '-M84 0Q90 0 90 6V24Q90 30 96 30Q90 30 90 36V54Q90 60 84 60'], { fill: 'none' }),
  shape('Left brace', 'curly bracket,group,basic', [16, 72], '-M16 0Q8 0 8 8V28Q8 36 0 36Q8 36 8 44V64Q8 72 16 72', { fill: 'none', points: '0 36', at: 'below' }),
  shape('Right brace', 'curly bracket,group,basic', [16, 72], '-M0 0Q8 0 8 8V28Q8 36 16 36Q8 36 8 44V64Q8 72 0 72', { fill: 'none', points: '16 36', at: 'below' }),
  shape('Text', 'label,caption,words,basic', [96, 24], '+B0 0 96 24', { fill: 'none', line: 'none', label: 'Text' }),
]);

function cog(teeth: number, outer: number, inner: number): string {
  const step = N / teeth, spot = (r: number, a: number): string => `${(36 + r * Math.sin(a)).toFixed(2)} ${(36 - r * Math.cos(a)).toFixed(2)}`;
  return `M${Array.from({ length: teeth }, (_, i) => { const a = i * step; return [spot(inner, a - step * 0.3), spot(outer, a - step * 0.19), spot(outer, a + step * 0.19), spot(inner, a + step * 0.3)].join('L'); }).join('L')}Z`;
}

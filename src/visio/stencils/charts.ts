// Pictures for business: how something is made up, how far it is, what is on top of what. Those that show numbers have them as
// their data and are drawn by them.
import { group, icon, lines, shape, span, stencil, type Box, type Extras, type Look, type Part, type Shape, type Size } from './build.ts';

type Paint = NonNullable<Look['fill']>;
const COLORS: readonly Paint[] = ['accent', 'accent2', 'accent3', 'accent4', 'accent5'], ON: Part = { line: 'white', text: 'on', size: 10, bold: true, inset: 1 }, B = 'business,chart,diagram';
const color = (i: number): Paint => COLORS[i % COLORS.length]!, dataOf = (values: readonly number[], letter = 'Value'): Readonly<Record<string, number>> => Object.fromEntries(values.map((value, i) => [`${letter}${i + 1}`, value]));
const prop = (key: string): string => `Sheet.1!Prop.${key}`, within = (formula: string, most = '1'): string => `MIN(${most},MAX(0,${formula}))`;

// ---- by numbers ----

const SHARES = [45, 25, 20, 10], sumOf = (count: number): string => Array.from({ length: count }, (_, i) => `MAX(0,Prop.Value${i + 1})`).join('+');
const slices = (inner: number, middle: number, r: number): readonly Part[] => SHARES.map((_, i) => ({ ...ON, fill: color(i), draw: `W${middle} ${middle} ${r} ${inner} {Sheet.1!User.To${i}} {Sheet.1!User.To${i + 1}}`, show: `${prop(`Value${i + 1}`)}>0` }));
const PIE: Extras = { draw: '+B0 0 108 108', fill: 'none', line: 'none', at: 'below', data: dataOf(SHARES), user: { To0: 0, ...Object.fromEntries(SHARES.map((_, i) => [`To${i + 1}`, `=MIN(0.99999,(${sumOf(i + 1)})/MAX(0.000001,${sumOf(SHARES.length)}))`])) }, points: '54 0,108 54,54 108,0 54' };
const DONE = within(`${prop('Complete')}/100`, '0.99999');
const ball = (name: string, value: number): Shape => icon(name, `${B},rating,score,circle,quarter`, [24, 24], [{ fill: 'line', line: 'none', draw: `W12 12 11 0 0 {${DONE}}`, show: `${prop('Complete')}>0` }], { draw: 'O12 12 11', fill: 'paper', data: { Complete: value } });
const HEIGHTS = [40, 65, 50, 90, 75], tallest = `MAX(0.000001,${HEIGHTS.map((_, i) => prop(`Value${i + 1}`)).join(',')})`;
const bars = (isUpright: boolean): readonly Part[] => HEIGHTS.map((_, i): Part => {
  const share = within(`${prop(`Value${i + 1}`)}/${tallest}`), box: Box = isUpright ? [10 + i * 25, 8, 17, 82] : [18, 8 + i * 17, 118, 11];
  return { fill: 'accent', line: 'none', box, draw: `B0 0 ${box[2]} ${box[3]}`, cells: isUpright ? { Height: `=Sheet.1!Height*0.82*${share}`, PinY: '=Sheet.1!Height*0.1', LocPinY: 0 } : { Width: `=Sheet.1!Width*0.82*${share}`, PinX: '=Sheet.1!Width*0.125', LocPinX: 0 } };
});
const place = (i: number): string => `{Width*${(0.12 + i * 0.19).toFixed(3)}} {Height*(0.1+0.8*${within(`${prop(`Value${i + 1}`)}/${tallest}`)})}`;

// ---- one above the other ----

// Slices of a triangle, or of a funnel when it stands on its tip: `narrow` is how wide the last one is where it ends. The tip is
// higher than the others, to have room for a word.
function layers(count: number, isFunnel: boolean, [w, h]: Size = [144, 120], narrow = 0): readonly Part[] {
  const tip = isFunnel ? h / count : Math.max(h / count, h * 0.34), edge = (i: number): number => (i ? tip + (i - 1) * (h - tip) / (count - 1) : 0), gap = 1.5, half = (y: number): number => (narrow + (w - narrow) * (isFunnel ? h - y : y) / h) / 2, spot = (side: -1 | 1, y: number): string => `${(w / 2 + side * half(y)).toFixed(2)} ${y.toFixed(2)}`;
  return Array.from({ length: count }, (_, i): Part => {
    const top = edge(i) + (i ? gap : 0), below = edge(i + 1) - (i < count - 1 ? gap : 0), isTip = !isFunnel && i === 0, wide = isTip ? 2 * half(below) : half(top) + half(below);
    return { ...ON, line: 'none', fill: color(i), draw: `M${spot(-1, top)}L${spot(1, top)}L${spot(1, below)}L${spot(-1, below)}Z`, at: [w / 2 - wide / 2, top, wide, below - top], label: isTip ? 'Top' : `Level ${i + 1}`, ...(isTip && { anchor: 'bottom', inset: 3 }) };
  });
}
const venn = (name: string, words: string, of: Size, circles: readonly (readonly [x: number, y: number, r: number])[]): Shape => group(name, `${B},overlap,circles,sets,${words}`, of, circles.map(([x, y, r], i) => ({
  fill: color(i), line: 'white', box: [x - r, y - r, 2 * r, 2 * r] as const, draw: `O${r} ${r} ${r}`, cells: { FillForegndTrans: 0.35 }, text: 'on', bold: true, size: 10,
  at: [r - 26 + (x - of[0] / 2) * 0.45, r - 12 + (y - of[1] / 2) * 0.45, 52, 24] as const, inset: 0, label: `Set ${i + 1}`,
})), { square: true, points: '' });

// ---- tables ----

const table = (across: number, down: number, [w, h]: Size, paint: (x: number, y: number) => Paint, label: (x: number, y: number) => string, more: Part = {}): readonly Part[] =>
  Array.from({ length: across * down }, (_, i): Part => { const x = i % across, y = Math.floor(i / across); return { line: 'white', weight: 1.5, box: [x * w / across, y * h / down, w / across, h / down], draw: `B0 0 ${w / across} ${h / down}`, fill: paint(x, y), label: label(x, y), size: 10, ...more }; });
const RISK: readonly Paint[] = ['green', 'green', 'amber', 'red', 'red'];
const steps = (count: number, [w, h]: Size): readonly Part[] => Array.from({ length: count }, (_, i): Part => ({ ...ON, line: 'none', fill: color(i), box: [i * w / count, h - (i + 1) * h / count, w / count - 1.5, (i + 1) * h / count], draw: `B0 0 ${w / count} ${(i + 1) * h / count}`, anchor: 'top', inset: 4, label: `Step ${i + 1}`, size: 9 }));
const chain = (count: number): readonly Part[] => Array.from({ length: count }, (_, i): Part => { const w = 252 / count, x = i * w; return { ...ON, line: 'none', fill: color(i), draw: `M${x} 0H${x + w - 2}L${x + w + 10} 24L${x + w - 2} 48H${x}${i ? `L${x + 12} 24Z` : 'Z'}`, at: [x + (i ? 10 : 0), 0, w - (i ? 6 : 0), 48], label: `Step ${i + 1}` }; });
const turn = (count: number): readonly Part[] => Array.from({ length: count }, (_, i): Part => { const a = 2 * Math.PI * (i + 0.5) / count; return { ...ON, line: 'white', weight: 2, fill: color(i), draw: `W72 72 71 38 ${(i / count).toFixed(4)} ${((i + 1) / count).toFixed(4)}`, at: [72 + 54 * Math.sin(a) - 24, 72 - 54 * Math.cos(a) - 10, 48, 20], label: `Part ${i + 1}`, size: 9 }; });
const around = (count: number): readonly Part[] => Array.from({ length: count }, (_, i): Part[] => { const a = 2 * Math.PI * i / count, x = +(78 + 58 * Math.sin(a)).toFixed(2), y = +(78 - 58 * Math.cos(a)).toFixed(2); return [lines(`-M78 78L${x} ${y}`), { box: [x - 19, y - 19, 38, 38], fill: 'fill', draw: 'O19 19 19', label: `Part ${i + 1}`, size: 8, inset: 0 }]; }).flat();
const star = (x: number, r: number, middle: number): string => `${Array.from({ length: 10 }, (_, i) => { const a = Math.PI * i / 5, long = i % 2 ? r * 0.42 : r; return `${i ? 'L' : 'M'}${(x + long * Math.sin(a)).toFixed(2)} ${(middle - long * Math.cos(a)).toFixed(2)}`; }).join('')}Z`;

export default stencil('charts', [
  icon('Pie chart', `${B},shares,parts,percent`, [108, 108], slices(0, 54, 53), { ...PIE, size: 9 }),
  icon('Donut chart', `${B},ring,shares,parts,percent`, [108, 108], slices(31, 54, 53), { ...PIE, at: [27, 34, 54, 40], label: 'Total', bold: true, size: 10 }),
  group('Column chart', `${B},bars,upright,compare,numbers`, [144, 100], [...bars(true), lines('-M4 4V90H140', { line: 'open' })], { draw: '+B0 0 144 100', fill: 'none', line: 'none', data: dataOf(HEIGHTS), at: 'below', size: 9 }),
  group('Bar chart', `${B},bars,lying,compare,numbers`, [144, 100], [...bars(false), lines('-M18 2V96', { line: 'open' })], { draw: '+B0 0 144 100', fill: 'none', line: 'none', data: dataOf(HEIGHTS), at: 'below', size: 9 }),
  group('Line chart', `${B},trend,over time,numbers`, [144, 100], [lines('-M4 4V90H140', { line: 'open' }), lines(`-M${HEIGHTS.map((_, i) => place(i)).join('L')}`, { line: 'accent', weight: 2.25 }), ...HEIGHTS.map((_, i): Part => ({ fill: 'accent', line: 'white', draw: `O${place(i)} 3.500` }))], { draw: '+B0 0 144 100', fill: 'none', line: 'none', data: dataOf(HEIGHTS), at: 'below', size: 9 }),
  icon('Progress ring', `${B},percent,complete,donut`, [84, 84], [{ fill: 'accent', line: 'none', draw: `W42 42 41 31 0 {${DONE}}`, show: `${prop('Complete')}>0` }], { draw: ['O42 42 41', 'O42 42 31'], fill: 'pale', line: 'none', text: 'dark', data: { Complete: 65 }, at: [12, 26, 60, 32], bold: true, size: 14, label: '{=Prop.Complete|0}%' }),
  group('Progress bar', `${B},percent,complete,status`, [144, 14], [{ fill: 'accent', line: 'none', draw: 'B0 0 144 14', cells: { Width: `=Sheet.1!Width*${within(`${prop('Complete')}/100`)}`, PinX: '=Width*0.5', Rounding: '=Height*0.5' } }], { draw: '+B0 0 144 14', fill: 'pale', line: 'none', text: 'dark', cells: { Rounding: '=Height*0.5' }, data: { Complete: 60 }, at: [148, -2, 44, 18], align: 'left', size: 9, inset: 0, label: '{=Prop.Complete|0}%', margin: [0, 2, 40, 2] }),
  icon('Gauge', `${B},dial,speedometer,meter,needle`, [120, 72], [
    ...(['red', 'amber', 'green'] as const).map((paint, i): Part => ({ fill: paint, line: 'white', draw: `W60 62 59 40 ${(0.75 + i / 6).toFixed(5)} ${(0.75 + (i + 1) / 6).toFixed(5)}` })),
    { fill: 'open', line: 'none', draw: `M{Width*0.5-0.05*COS(Sheet.1!User.Turn)} {Height*0.139+0.05*SIN(Sheet.1!User.Turn)}L{Width*0.5+Width*0.4*SIN(Sheet.1!User.Turn)} {Height*0.139+Width*0.4*COS(Sheet.1!User.Turn)}L{Width*0.5+0.05*COS(Sheet.1!User.Turn)} {Height*0.139-0.05*SIN(Sheet.1!User.Turn)}Z` }, { fill: 'open', line: 'none', draw: 'O60 62 6' },
  ], { draw: '+B0 0 120 72', fill: 'none', line: 'none', data: { Value: 70 }, user: { Turn: `=3.1415927*(${within('Prop.Value/100')}-0.5)` }, bold: true, size: 11, label: '{=Prop.Value|0}', points: '60 72' }),
  ball('Empty ball', 0),
  ball('Quarter ball', 25),
  ball('Half ball', 50),
  ball('Three-quarter ball', 75),
  ball('Full ball', 100),
  group('Star rating', `${B},score,stars,review`, [108, 22], Array.from({ length: 5 }, (_, i): Part => ({ fill: 'amber', line: 'none', draw: star(11 + i * 21.500, 10.500, 11.500), show: `${prop('Stars')}>=${i + 0.5}` })), { draw: Array.from({ length: 5 }, (_, i) => star(11 + i * 21.500, 10.500, 11.500)), fill: 'pale', line: 'none', square: true, data: { Stars: 4 }, at: 'below', size: 9, points: '' }),
  group('Number card', `${B},kpi,figure,dashboard,metric`, [108, 66], [{ fill: 'none', line: 'none', box: [0, 6, 108, 34], label: '#{=Sheet.1!Prop.Value|#,##0.##}', size: 20, inset: 0 }, { fill: 'none', line: 'none', box: [0, 40, 108, 18], label: '{=Sheet.1!Prop.Name}', size: 9, inset: 0 }], { draw: 'B0 0 108 66', round: 6, data: { Name: 'Orders', Value: 1250 } }),
  icon('Traffic light', `${B},status,red,amber,green,signal`, [30, 72], (['red', 'amber', 'green'] as const).map((paint, i): Part => ({ fill: `=IF(STRSAME(${prop('Status')},"${paint}"),${{ red: 'RGB(214,69,69)', amber: 'RGB(242,177,52)', green: 'RGB(60,157,107)' }[paint]},RGB(255,255,255))`, draw: `O15 ${14 + i * 22} 8.500` })), { draw: 'B0 0 30 72 6', data: { Status: ['green', 'red;amber;green'] }, choose: 'Status' }),
  group('Thermometer', `${B},level,goal,fundraising`, [30, 108], [{ fill: 'red', line: 'none', draw: 'O15 93 9.500' }, { fill: 'red', line: 'none', box: [11, 6, 8, 82], draw: 'B0 0 8 82', cells: { Height: `=Sheet.1!Height*(0.06+0.74*${within(`${prop('Complete')}/100`)})`, PinY: '=Sheet.1!Height*0.16', LocPinY: 0 } }], { draw: 'M7 82V9A8 8 0 0 1 23 9V82A13.500 13.500 0 1 1 7 82Z', square: true, data: { Complete: 60 }, at: 'below', size: 9 }),

  venn('Venn diagram, two', 'both', [144, 96], [[48, 48, 47], [96, 48, 47]]),
  venn('Venn diagram, three', 'all', [132, 126], [[66, 43, 42], [43, 83, 42], [89, 83, 42]]),
  venn('Venn diagram, four', 'all', [144, 144], [[72, 43, 42], [101, 72, 42], [72, 101, 42], [43, 72, 42]]),
  group('Onion diagram', `${B},layers,nested,circles,stacked venn`, [132, 132], [66, 50, 34, 18].map((r, i): Part => ({ ...ON, fill: color(i), draw: `O66 ${132 - r} ${r - 0.5}`, at: [30, i === 3 ? 104 : 132 - 2 * r + 2, 72, i === 3 ? 20 : 14], label: i === 3 ? 'Core' : `Layer ${3 - i}`, size: 8, inset: 0 })), { square: true, points: '66 0,132 66,66 132,0 66' }),
  group('Pyramid, three', `${B},triangle,hierarchy,levels`, [144, 120], layers(3, false), { points: '' }),
  group('Pyramid, four', `${B},triangle,hierarchy,levels`, [144, 120], layers(4, false), { points: '' }),
  group('Pyramid, five', `${B},triangle,hierarchy,levels`, [144, 120], layers(5, false), { points: '' }),
  group('Funnel, three', `${B},sales,filter,stages,conversion`, [144, 108], layers(3, true, [144, 108], 40), { points: '' }),
  group('Funnel, four', `${B},sales,filter,stages,conversion`, [144, 108], layers(4, true, [144, 108], 40), { points: '' }),
  group('Funnel, five', `${B},sales,filter,stages,conversion`, [144, 108], layers(5, true, [144, 108], 40), { points: '' }),
  group('Matrix', `${B},two by two,quadrants,2x2,priorities`, [156, 156], [...table(2, 2, [144, 144], (x, y) => color(x + 2 * y), (x, y) => `Field ${1 + x + 2 * y}`, { text: 'on', bold: true }).map((part): Part => ({ ...part, box: [part.box![0] + 12, part.box![1], part.box![2], part.box![3]] })), { ...lines('-M8 144V2'), end: 4, line: 'open' }, { ...lines('-M12 148H154'), end: 4, line: 'open' }], { points: '' }),
  group('SWOT', `${B},strengths,weaknesses,opportunities,threats,analysis`, [216, 162], table(2, 2, [216, 162], (x, y) => (['accent2', 'accent3', 'accent', 'accent5'] as const)[x + 2 * y]!, (x, y) => `#${['Strengths', 'Weaknesses', 'Opportunities', 'Threats'][x + 2 * y]}`, { text: 'on', anchor: 'top', align: 'left', inset: 6 }), { points: '' }),
  group('Risk matrix', `${B},probability,impact,heat map,3x3`, [144, 144], table(3, 3, [144, 144], (x, y) => RISK[x + 2 - y]!, (x, y) => ['Low', 'Low', 'Medium', 'High', 'High'][x + 2 - y]!, { text: 'on', size: 9 }), { points: '' }),
  group('Target', `${B},goal,bullseye,rings,aim`, [96, 96], [{ fill: 'white', line: 'none', draw: 'O48 48 38' }, { fill: 'red', line: 'none', draw: 'O48 48 28' }, { fill: 'white', line: 'none', draw: 'O48 48 18' }, { fill: 'red', line: 'none', draw: 'O48 48 8' }], { draw: 'O48 48 48', fill: 'red', line: 'none', square: true, at: 'below', size: 9 }),
  group('Cycle, three', `${B},ring,loop,phases`, [144, 144], turn(3), { square: true, points: '' }),
  group('Cycle, four', `${B},ring,loop,phases,plan do check act`, [144, 144], turn(4), { square: true, points: '' }),
  group('Cycle, six', `${B},ring,loop,phases`, [144, 144], turn(6), { square: true, points: '' }),
  group('Hub and spokes', `${B},star,center,related`, [156, 156], [...around(6), { ...ON, line: 'none', fill: 'accent', box: [54, 54, 48, 48], draw: 'O24 24 24', label: 'Center', size: 10 }], { square: true, points: '' }),
  group('Steps', `${B},stairs,growth,maturity,levels`, [168, 108], steps(4, [168, 108]), { points: '' }),
  group('Process, three steps', `${B},chevrons,phases,arrows`, [264, 48], chain(3), { points: '0 24,264 24', keep: [0, 0, 14, 0] }),
  group('Process, four steps', `${B},chevrons,phases,arrows`, [264, 48], chain(4), { points: '0 24,264 24', keep: [0, 0, 14, 0] }),
  group('Pillars', `${B},temple,strategy,house,foundation`, [168, 126], [{ ...ON, line: 'none', fill: 'accent', draw: 'M84 0L168 34H0Z', at: [44, 14, 80, 20], label: 'Goal' }, ...[0, 1, 2].map((i): Part => ({ ...ON, line: 'none', fill: color(i + 1), box: [6 + i * 54, 38, 48, 66], draw: 'B0 0 48 66', label: `Pillar ${i + 1}`, size: 9 })), { ...ON, line: 'none', fill: 'accent', box: [0, 108, 168, 18], draw: 'B0 0 168 18', label: 'Foundation' }], { points: '' }),

  span('Spine', `${B},fishbone,cause and effect,ishikawa`, [324, 0], '-M0 0H324', { fill: 'none', weight: 2.25, end: 4, points: '', margin: [0, 8, 0, 8] }),
  shape('Effect', `${B},fishbone,cause and effect,ishikawa,head`, [96, 60], 'M0 0H76L96 30L76 60H0Z', { keep: [0, 0, 20, 0], at: [0, 0, 84, 60], size: 11, bold: true, label: 'Effect', points: '0 30' }),
  span('Category', `${B},fishbone,cause and effect,ishikawa,bone`, [108, 0], '-M0 0H108', { fill: 'none', weight: 1.5, end: 4, size: 10, bold: true, points: '', at: [-42, -9, 84, 18], label: 'Category', cells: { TxtPinX: 0, TxtAngle: '=-Angle', TextBkgnd: 2 }, margin: [40, 10, 0, 10] }),
  span('Cause', `${B},fishbone,cause and effect,ishikawa,branch`, [84, 0], '-M0 0H84', { fill: 'none', end: 4, size: 9, at: [0, -17, 72, 16], anchor: 'bottom', align: 'left', inset: 0, label: 'Cause', points: '', margin: [0, 18, 0, 6] }),
  shape('Decision', `${B},decision tree,choice,square`, [36, 36], 'B0 0 36 36', { square: true, at: 'below', size: 9 }),
  shape('Chance', `${B},decision tree,probability,circle`, [36, 36], 'O18 18 18', { square: true, at: 'below', size: 9 }),
  shape('Outcome', `${B},decision tree,end,triangle,payoff`, [36, 36], 'M36 0V36L0 18Z', { square: true, at: [40, 6, 84, 24], align: 'left', size: 9, label: 'Outcome', points: '0 18', margin: [0, 0, 60, 0] }),
]);

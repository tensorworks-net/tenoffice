// Rooms seen from above, with walls, doors and what stands in them, for pages with a scale. All sizes and places here are real
// inches: a door is 36 wide, whatever that comes to on paper.
import { group, icon, lines, shape, span, stencil, type Draw, type Extras, type Part, type Shape, type Size } from './build.ts';

const F = 'floor plan,building,architecture', SCALE = 48, SMALL: Extras = { size: 8, points: '' };
const wall = (name: string, words: string, of: Size, more: Extras = {}, draw: Draw = `B0 0 ${of[0]} ${of[1]}`): Shape => span(name, `${F},${words}`, of, draw, { ...SMALL, fill: 'open', line: 'open', weight: 0.75, at: [0, -16, of[0], 14], anchor: 'bottom', ...more });
const furniture = (name: string, words: string, of: Size, draw: Draw, parts: readonly Part[] = [], more: Extras = {}): Shape => group(name, `${F},furniture,${words}`, of, parts, { ...SMALL, draw, weight: 0.75, ...more });
const thin = (draw: Draw, more: Part = {}): Part => lines(draw, { weight: 0.5, ...more }), soft = (draw: Draw): Part => ({ fill: 'soft', weight: 0.5, draw }), white = (draw: Draw): Part => ({ fill: 'paper', weight: 0.5, draw });
// What is put in a wall covers it: it is as deep as the wall is thick, which is the last bit of its height.
const inWall = (name: string, words: string, of: Size, deep: number, parts: readonly Part[], more: Extras = {}): Shape => group(name, `${F},${words}`, of, [{ fill: 'paper', line: 'none', draw: `+B0 ${of[1] - deep} ${of[0]} ${deep}` }, thin(`-M0 ${of[1] - deep}V${of[1]}M${of[0]} ${of[1] - deep}V${of[1]}`, { weight: 1 }), ...parts], { ...SMALL, draw: `+B0 0 ${of[0]} ${of[1]}`, fill: 'none', line: 'none', weight: 0.75, keep: [0, 0, 0, deep], ...more });
const leaf = (x: number, isRight = false): Part => ({ fill: 'fill', weight: 0.75, draw: `B${isRight ? x - 1.5 : x} 0 1.500 36` });
const chair = (x: number, y: number, side: 'up' | 'down' | 'left' | 'right'): readonly Part[] => {
  const [bx, by, bw, bh] = { up: [x - 9, y - 10, 18, 3], down: [x - 9, y + 7, 18, 3], left: [x - 10, y - 9, 3, 18], right: [x + 7, y - 9, 3, 18] }[side] as [number, number, number, number];
  return [{ fill: 'fill', weight: 0.75, draw: `B${x - 8} ${y - 8} 16 16 3` }, { fill: 'soft', weight: 0.75, draw: `B${bx} ${by} ${bw} ${bh} 1.500` }];
};
const treads = (from: number, to: number, step: number, line: (at: number) => string): string => { let all = ''; for (let at = from; at < to - 0.1; at += step) all += line(+at.toFixed(2)); return all; };
const drum = (label: string): Part => ({ ...white('O9 9 9'), box: [4.5, 6, 18, 18], label, size: 7, inset: 0 });
const burner = (x: number, y: number, r: number): readonly string[] => [`O${x} ${y} ${r}`, `O${x} ${y} ${r * 0.45}`];
const seats = (count: number, [w, h]: Size, r: number): readonly Part[] => Array.from({ length: count }, (_, i): Part => { const a = 2 * Math.PI * i / count; return { fill: 'fill', weight: 0.75, draw: `O${(w / 2 + r * Math.sin(a)).toFixed(2)} ${(h / 2 - r * Math.cos(a)).toFixed(2)} 8.500` }; });

export default stencil('floor-plan', [
  wall('Outer wall', 'wall,exterior,thick', [120, 8]),
  wall('Inner wall', 'wall,interior,partition', [120, 4.5]),
  wall('Low wall', 'wall,half,parapet', [120, 6], { fill: 'paper' }),
  wall('Glass wall', 'wall,window,partition', [120, 4], { fill: 'paper' }, ['B0 0 120 4', '-M0 2H120']),
  group('Room', `${F},walls,square,space`, [156, 132], [], { size: 9, points: '', draw: 'M0 0H156V132H0ZM6 6V126H150V6Z', fill: 'open', line: 'open', weight: 0.75, keep: [6, 6, 6, 6], text: 'dark', bold: true, label: 'Room' }),
  group('L-shaped room', `${F},walls,corner,space`, [180, 156], [], { size: 9, points: '', draw: 'M0 0H96V66H180V156H0ZM6 6V150H174V72H90V6Z', fill: 'open', line: 'open', weight: 0.75, keep: [6, 6, 6, 6], text: 'dark', at: [6, 76, 168, 70], bold: true, label: 'Room' }),
  shape('Space', `${F},area,room,zone,square feet`, [144, 120], '+B0 0 144 120', { size: 9, points: '', fill: 'area', line: 'none', cells: { FillForegndTrans: 0.35 }, label: '#Room\n{=Width*Height/144|0} sq. ft.' }),
  shape('Square column', `${F},pillar,post,structure`, [12, 12], 'B0 0 12 12', { ...SMALL, fill: 'open', line: 'open', square: true, at: 'below' }),
  shape('Round column', `${F},pillar,post,structure`, [12, 12], 'O6 6 6', { ...SMALL, fill: 'open', line: 'open', square: true, at: 'below' }),

  inWall('Door', 'swing,opening,entrance', [36, 42], 6, [leaf(0), thin('-M0 0A36 36 0 0 1 36 36')]),
  inWall('Door, right', 'swing,opening,entrance', [36, 42], 6, [leaf(36, true), thin('-M36 0A36 36 0 0 0 0 36')]),
  inWall('Double door', 'swing,opening,entrance,two', [72, 42], 6, [leaf(0), leaf(72, true), thin('-M0 0A36 36 0 0 1 36 36M72 0A36 36 0 0 0 36 36')]),
  group('Swinging door', `${F},both ways,opening,kitchen`, [36, 78], [{ fill: 'paper', line: 'none', draw: '+B0 36 36 6' }, thin('-M0 36V42M36 36V42', { weight: 1 }), leaf(0), thin(['-M0 0A36 36 0 0 1 36 36', '-M0 78A36 36 0 0 0 36 42'])], { ...SMALL, draw: '+B0 0 36 78', fill: 'none', line: 'none' }),
  inWall('Sliding door', 'opening,patio', [72, 6], 6, [white(['B0 0.500 38 2.300', 'B34 3.200 38 2.300'])], { keep: [0, 0, 0, 0] }),
  inWall('Pocket door', 'opening,sliding', [66, 6], 6, [{ fill: 'open', weight: 0.75, draw: ['B30 0 36 1.500', 'B30 4.500 36 1.500'] }, white('B8 2.250 34 1.500')], { keep: [0, 0, 0, 0] }),
  inWall('Folding door', 'opening,bifold,closet', [48, 24], 6, [{ fill: 'none', weight: 1.25, draw: '-M0 18L9 2L18 18M48 18L39 2L30 18' }]),
  inWall('Opening', 'passage,gap,no door', [36, 6], 6, [thin('-M0 0H36M0 6H36', { dash: 2 })], { keep: [0, 0, 0, 0] }),
  inWall('Garage door', 'overhead,car', [96, 24], 6, [thin('-B0 0 96 18', { dash: 2 }), white('B0 19.500 96 3')]),
  group('Revolving door', `${F},entrance,round`, [84, 84], [lines('-M16 16L68 68M68 16L16 68', { weight: 1 })], { ...SMALL, square: true, draw: ['+O42 42 40', '-M14 12A40 40 0 0 0 14 72M70 12A40 40 0 0 1 70 72'], fill: 'paper', weight: 2, at: 'below' }),
  inWall('Window', 'glass,opening', [36, 6], 6, [white('B0 0 36 6'), thin('-M0 3H36')], { keep: [0, 0, 0, 0] }),
  inWall('Wide window', 'glass,opening,double', [72, 6], 6, [white('B0 0 72 6'), thin('-M0 3H72M36 0V6')], { keep: [0, 0, 0, 0] }),
  inWall('Casement window', 'glass,opening,swing', [36, 24], 6, [white('B0 18 36 6'), thin('-M0 21H36M0 18V0A18 18 0 0 1 18 18M36 18V0A18 18 0 0 0 18 18')]),

  furniture('Stairs', 'steps,up,down,floor', [42, 120], 'B0 0 42 120', [thin(`-${treads(10, 120, 10, (y) => `M0 ${y}H42`)}`), lines('-M21 116V6', { end: 4, weight: 0.75 })], { label: '' }),
  furniture('Stairs with a landing', 'steps,corner,l-shaped,floor', [120, 120], 'M0 0H42V78H120V120H0Z', [thin(`-${treads(8, 79, 10, (y) => `M0 ${y}H42`)}M42 78V120${treads(52, 119, 10, (x) => `M${x} 78V120`)}`), lines('-M116 99H21V6', { end: 4, weight: 0.75 })]),
  furniture('Stairs with a turn', 'steps,u-shaped,return,floor', [84, 126], 'B0 0 84 126', [thin(`-M0 42H84M42 42V126${treads(52, 125, 10, (y) => `M0 ${y}H84`)}`), lines('-M63 122V21H21V118', { end: 4, weight: 0.75 })]),
  furniture('Spiral stairs', 'steps,round,winding', [60, 60], 'O30 30 30', [thin(`-${Array.from({ length: 12 }, (_, i) => { const a = i * Math.PI / 6; return `M${(30 + 5 * Math.sin(a)).toFixed(2)} ${(30 - 5 * Math.cos(a)).toFixed(2)}L${(30 + 30 * Math.sin(a)).toFixed(2)} ${(30 - 30 * Math.cos(a)).toFixed(2)}`; }).join('')}`), soft('O30 30 5')], { square: true, at: 'below' }),
  furniture('Ramp', 'slope,wheelchair,access', [120, 42], 'B0 0 120 42', [thin('-M0 0L116 21L0 42'), lines('-M10 21H112', { end: 4, weight: 0.75 })]),
  furniture('Elevator', 'lift,floor', [72, 66], 'B0 0 72 66', [thin(['-B6 6 60 50', '-M6 6L66 56M66 6L6 56']), white(['B8 60 29 3', 'B35 60 29 3'])]),

  furniture('Single bed', 'bedroom,sleep,twin', [39, 78], 'B0 0 39 78 2', [white('B6 5 27 14 4'), soft('M0 28H39V76A2 2 0 0 1 37 78H2A2 2 0 0 1 0 76Z'), thin('-M0 36H39')]),
  furniture('Double bed', 'bedroom,sleep,queen', [60, 82], 'B0 0 60 82 2', [white(['B5 5 23 14 4', 'B32 5 23 14 4']), soft('M0 28H60V80A2 2 0 0 1 58 82H2A2 2 0 0 1 0 80Z'), thin('-M0 36H60')]),
  furniture('Nightstand', 'bedroom,table,lamp', [20, 18], 'B0 0 20 18 1', [thin(['-O10 9 5.500', '-O10 9 2'])]),
  furniture('Wardrobe', 'bedroom,closet,clothes', [72, 24], 'B0 0 72 24', [thin(`-M3 12H69${treads(9, 68, 6, (x) => `M${x} 5V19`)}`)]),
  furniture('Dresser', 'bedroom,drawers,chest', [60, 20], 'B0 0 60 20', [thin('-M0 17H60M30 17V20M20 18.500V18.600')]),
  furniture('Sofa', 'living room,couch,three seats', [84, 36], 'B0 0 84 36 5', [soft(['B8 10 22.700 25 2', 'B30.700 10 22.600 25 2', 'B53.300 10 22.700 25 2'])]),
  furniture('Love seat', 'living room,couch,sofa,two seats', [60, 36], 'B0 0 60 36 5', [soft(['B8 10 22 25 2', 'B30 10 22 25 2'])]),
  furniture('Armchair', 'living room,seat', [36, 36], 'B0 0 36 36 5', [soft('B7 10 22 25 2')]),
  furniture('Corner sofa', 'living room,couch,sectional,l-shaped', [96, 84], 'M5 0H91A5 5 0 0 1 96 5V31A5 5 0 0 1 91 36H36V79A5 5 0 0 1 31 84H5A5 5 0 0 1 0 79V5A5 5 0 0 1 5 0Z', [soft(['B10 10 25 25 2', 'B35 10 27 25 2', 'B62 10 27 25 2', 'B10 35 25 22 2', 'B10 57 25 21 2'])]),
  furniture('Coffee table', 'living room', [42, 22], 'B0 0 42 22 3', [thin('-B3 3 36 16 2')]),
  furniture('Television', 'living room,tv,screen', [50, 14], 'B0 4 50 10', [{ fill: 'open', line: 'none', draw: 'B4 0 42 3 1' }]),
  furniture('Fireplace', 'living room,chimney', [60, 24], 'M0 0H60V24H46L42 8H18L14 24H0Z', [], { fill: 'soft' }),
  furniture('Piano', 'music,grand', [58, 66], 'M0 0H58V14H56V34C56 46 42 44 38 54C34 66 4 70 2 48V14H0Z', [white('B2 3 54 9'), thin(`-${treads(6, 55, 4, (x) => `M${x} 3V12`)}`)]),
  furniture('Rug', 'carpet,floor', [96, 60], 'B0 0 96 60', [thin('-B4 4 88 52')], { cells: { FillForegndTrans: 0.4 } }),
  furniture('Table with four chairs', 'dining,kitchen,eat', [62, 66], '+B0 0 62 66', [...chair(18, 10, 'up'), ...chair(44, 10, 'up'), ...chair(18, 56, 'down'), ...chair(44, 56, 'down'), { fill: 'soft', weight: 0.75, draw: 'B4 15 54 36 2' }], { fill: 'none', line: 'none' }),
  furniture('Table with six chairs', 'dining,conference,eat', [98, 66], '+B0 0 98 66', [...[23, 49, 75].flatMap((x) => [...chair(x, 10, 'up'), ...chair(x, 56, 'down')]), { fill: 'soft', weight: 0.75, draw: 'B6 15 86 36 2' }], { fill: 'none', line: 'none' }),
  furniture('Round table with chairs', 'dining,meeting,eat', [78, 78], '+B0 0 78 78', [...seats(4, [78, 78], 29), { fill: 'soft', weight: 0.75, draw: 'O39 39 22' }], { fill: 'none', line: 'none', square: true }),
  furniture('Conference table', 'office,meeting,boat', [156, 84], '+B0 0 156 84', [...[30, 62, 94, 126].flatMap((x) => [...chair(x, 10, 'up'), ...chair(x, 74, 'down')]), ...chair(10, 42, 'left'), ...chair(146, 42, 'right'), { fill: 'soft', weight: 0.75, draw: 'M16 24C50 14 106 14 140 24V60C106 70 50 70 16 60Z' }], { fill: 'none', line: 'none' }),
  furniture('Chair', 'seat', [18, 20], '+B0 0 18 20', chair(9, 10, 'up'), { fill: 'none', line: 'none' }),
  furniture('Desk chair', 'office,seat,swivel', [26, 26], '+B0 0 26 26', [soft(['B3 8 4 13 2', 'B19 8 4 13 2']), { fill: 'fill', weight: 0.75, draw: 'B5 6 16 17 4' }, { fill: 'soft', weight: 0.75, draw: 'M4 5C8 1 18 1 22 5L20.500 8C17 5.500 9 5.500 5.500 8Z' }], { fill: 'none', line: 'none' }),
  furniture('Desk', 'office,work,table', [60, 30], 'B0 0 60 30 1', [thin('-B20 5 20 12 1'), { fill: 'open', line: 'none', draw: 'B16 1.500 28 1.500' }]),
  furniture('Corner desk', 'office,work,table,l-shaped', [66, 66], 'M0 0H66V28H28V66H0Z', [thin('-M0 0L28 28'), { fill: 'open', line: 'none', draw: 'M4 16L16 4L17.500 5.500L5.500 17.500Z' }]),
  furniture('Bookcase', 'shelf,office,library', [48, 12], 'B0 0 48 12', [thin(`-M0 2H48${treads(4, 47, 4, (x) => `M${x} 2V12`)}`)]),
  furniture('File cabinet', 'office,drawers,storage', [18, 28], 'B0 0 18 28', [thin('-M0 25H18M6 26.500H12')]),
  furniture('Cabinet', 'storage,cupboard', [36, 18], 'B0 0 36 18', [thin('-M0 18L36 0M0 0L36 18')]),
  icon('Plant', `${F},furniture,pot,green`, [24, 24], [{ fill: 'green', weight: 0.5, draw: `${Array.from({ length: 8 }, (_, i) => { const a = i * Math.PI / 4, spot = (r: number, off: number): string => `${(12 + r * Math.sin(a + off)).toFixed(2)} ${(12 - r * Math.cos(a + off)).toFixed(2)}`; return `${i ? 'L' : 'M'}${spot(4, -0.39)}Q${spot(11, -0.42)} ${spot(12, 0)}Q${spot(11, 0.42)} ${spot(4, 0.39)}`; }).join('')}Z` }], { ...SMALL }),

  span('Counter', `${F},kitchen,worktop`, [72, 25], 'B0 0 72 25', { ...SMALL, weight: 0.75 }),
  furniture('Corner counter', 'kitchen,worktop', [48, 48], 'M0 0H48V25H25V48H0Z', []),
  furniture('Kitchen island', 'worktop,counter', [72, 36], 'B0 0 72 36 1', [thin('-B2 2 68 32 1')]),
  furniture('Sink', 'kitchen,water,basin', [24, 22], 'B0 0 24 22 1', [white('B3 6 18 13 3'), thin(['-O12 12.500 1.200', '-M12 2V8'])]),
  furniture('Double sink', 'kitchen,water,basin', [36, 22], 'B0 0 36 22 1', [white(['B3 6 14 13 3', 'B19 6 14 13 3']), thin(['-O10 12.500 1.200', '-O26 12.500 1.200', '-M18 2L14 8'])]),
  furniture('Range', 'kitchen,stove,oven,cook', [30, 26], 'B0 0 30 26 1', [white([...burner(8, 7.500, 4), ...burner(22, 7.500, 5), ...burner(8, 17.500, 5), ...burner(22, 17.500, 4)]), thin('-M0 23H30M6 24.500H24')]),
  furniture('Refrigerator', 'kitchen,fridge,freezer,cold', [36, 32], 'B0 0 36 32 1', [thin('-M0 28H36M18 28V32M15.500 29V31M20.500 29V31M4 4L32 24')]),
  furniture('Dishwasher', 'kitchen,appliance', [24, 24], 'B0 0 24 24', [thin('-M0 21H24')], { at: [0, 0, 24, 21], label: 'DW', size: 7, inset: 0 }),
  furniture('Washer', 'laundry,washing machine,appliance', [27, 27], 'B0 0 27 27 1', [drum('W'), thin('-M0 4H27')]),
  furniture('Dryer', 'laundry,appliance', [27, 27], 'B0 0 27 27 1', [drum('D'), thin('-M0 4H27')]),
  furniture('Toilet', 'bathroom,wc,restroom', [20, 28], 'B0 0 20 8 1', [{ fill: 'fill', weight: 0.75, draw: 'M4 8H16C19 13 19 28 10 28C1 28 1 13 4 8Z' }, white('M6 11.500H14C15.500 15 15.500 25 10 25C4.500 25 4.500 15 6 11.500Z')]),
  furniture('Washbasin', 'bathroom,sink,lavatory', [22, 18], 'M0 0H22V8C22 14 17 18 11 18C5 18 0 14 0 8Z', [white('O11 9.500 7 5.500'), thin('-M11 1V6')]),
  furniture('Vanity', 'bathroom,sink,cabinet', [48, 21], 'B0 0 48 21', [white('O24 11.500 9 6.500'), thin('-M24 1V7')]),
  furniture('Bathtub', 'bathroom,tub,bath', [60, 30], 'B0 0 60 30 1', [white('M10 4H48A8 11 0 0 1 48 26H10A6 6 0 0 1 4 20V10A6 6 0 0 1 10 4Z'), thin('-O11 15 1.500')]),
  furniture('Shower', 'bathroom,stall', [36, 36], 'B0 0 36 36', [thin('-M0 0L36 36M36 0L0 36', { line: 'gray' }), white('O18 18 2.500')]),

  span('Fence', `${F},garden,outside`, [120, 4], `-M0 2H120${treads(10, 119, 20, (x) => `M${x} 0L${x + 4} 4M${x + 4} 0L${x} 4`)}`, { ...SMALL, fill: 'none', weight: 0.75 }),
  icon('Tree', `${F},garden,outside,landscape`, [96, 96], [thin(`-${Array.from({ length: 9 }, (_, i) => { const a = 2 * Math.PI * i / 9; return `M48 48L${(48 + 34 * Math.sin(a)).toFixed(2)} ${(48 - 34 * Math.cos(a)).toFixed(2)}`; }).join('')}`)], { ...SMALL, weight: 0.75, fill: '#C5E3C8', draw: `${Array.from({ length: 12 }, (_, i) => { const at = (k: number): string => { const a = 2 * Math.PI * k / 12; return `${(48 + 42 * Math.sin(a)).toFixed(2)} ${(48 - 42 * Math.cos(a)).toFixed(2)}`; }; return `${i ? '' : `M${at(0)}`}A12 12 0 0 1 ${at(i + 1)}`; }).join('')}Z` }),
  furniture('Car', 'vehicle,garage,parking,outside', [72, 180], 'M16 2C28 -1 44 -1 56 2C66 5 69 12 69 24V160C69 172 64 178 54 179C42 180.500 30 180.500 18 179C8 178 3 172 3 160V24C3 12 6 5 16 2Z', [white(['M11 60C26 50 46 50 61 60L57 78C44 73 28 73 15 78Z', 'M14 146C28 150 44 150 58 146L62 162C46 167 26 167 10 162Z']), thin('-M11 64V158M61 64V158M15 78L14 146M57 78L58 146')]),
  shape('Parking space', `${F},car,outside,lot`, [108, 216], '-M0 0V216M108 0V216M0 0H108', { ...SMALL, fill: 'none', label: 'P', size: 14 }),
  span('Dimension', `${F},measure,length,size`, [120, 8], '-M0 0V8M120 0V8M0 4H120M-1.500 5.500L1.500 2.500M118.500 5.500L121.500 2.500', { ...SMALL, fill: 'none', weight: 0.5, keep: [2, 0, 2, 0], at: [0, -12, 120, 14], anchor: 'bottom', label: '{=Width|<IN,FT>0.## u}', margin: [0, 14, 0, 0] }),
  icon('North', `${F},compass,direction,map`, [36, 48], [{ fill: 'open', line: 'none', draw: 'M18 12L18 38L8 46Z' }, { fill: 'paper', weight: 0.75, draw: 'M18 12L28 46L18 38Z' }], { ...SMALL, fill: 'none', at: [6, -2, 24, 14], bold: true, size: 9, inset: 0, label: 'N' }),
], SCALE);

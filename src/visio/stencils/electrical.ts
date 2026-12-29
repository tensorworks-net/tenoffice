// Parts of electric circuits, by the signs of ANSI and IEC. Their wires are held at the ends of the leads.
import { connector, icon, lines, shape, solid, stencil, type Draw, type Extras, type Part, type Shape, type Size } from './build.ts';

const E = 'electrical,electronic,circuit,schematic', LEADS = '0 12,60 12', LONG: Size = [60, 24], DATA = { Name: '', Rating: '', Manufacturer: '', Model: '' } as const;
const OPEN: Extras = { fill: 'none', size: 9, data: DATA };
const part = (name: string, words: string, draw: Draw, more: Extras = {}, of: Size = LONG): Shape => icon(name, `${E},${words}`, of, draw, { ...OPEN, points: LEADS, ...more });
// What is drawn with fillings as well.
const made = (name: string, words: string, parts: readonly Part[], more: Extras = {}, of: Size = LONG): Shape => icon(name, `${E},${words}`, of, parts, { ...OPEN, line: 'none', draw: `+B0 0 ${of[0]} ${of[1]}`, points: LEADS, ...more });
const stroke = (draw: Draw, more: Part = {}): Part => lines(draw, { line: 'open', ...more }), ink = (draw: Draw): Part => solid(draw, { fill: 'open' }), body = (draw: Draw, more: Part = {}): Part => ({ fill: 'fill', line: 'open', draw, ...more });
const ZIGZAG = '-M0 12H14L16.700 5L22 19L27.300 5L32.700 19L38 5L43.300 19L46 12H60', TRIANGLE = 'M22 4L38 12L22 20Z', DIODE = '-M0 12H22M38 12H60M38 4V20', RAYS = (away: boolean): string => (away ? '-M41 3L47 -4M47 0.500V-4H42.500M45 7L51 0M51 4.500V0H46.500' : '-M47 -4L41 3M41 -1.500V3H45.500M51 0L45 7M45 2.500V7H49.500');
const round = (name: string, words: string, label: string, more: readonly Part[] = []): Shape => made(name, words, [stroke('-M0 18H12M48 18H60'), body('O30 18 18', { box: [12, 0, 36, 36], draw: 'O18 18 17.500', label, size: 14, inset: 0 }), ...more], { points: '0 18,60 18' }, [60, 36]);
const transistor = (name: string, words: string, parts: readonly Part[], points = '0 24,34 0,34 48'): Shape => made(name, `transistor,${words}`, parts, { points }, [48, 48]);
const RING = body('O27 24 19'), BASE = '-M0 24H20M34 48V37L20 29M20 19L34 11V0', FET = '-M0 32H17V14M34 48V34H22M22 14H34V0M22 24H34V34';

export default stencil('electrical', [
  part('Resistor', 'zigzag,ohm,ansi', ZIGZAG),
  made('Resistor, IEC', 'box,ohm', [stroke('-M0 12H12M48 12H60'), body('B12 5 36 14')]),
  part('Variable resistor', 'rheostat,arrow,adjustable', [ZIGZAG, '-M16 23L44 1M37.500 1H44V7.500']),
  part('Potentiometer', 'variable resistor,divider,knob', [ZIGZAG, '-M30 36V22M26 26.500L30 21.500L34 26.500'], { points: '0 12,60 12,30 36' }, [60, 36]),
  part('Capacitor', 'farad,plates', '-M0 12H27M33 12H60M27 2V22M33 2V22'),
  part('Polarized capacitor', 'electrolytic,farad,plus', ['-M0 12H26M31 12H60M26 2V22M35 2C30 7 30 17 35 22', '-M17 3V9M14 6H20']),
  part('Variable capacitor', 'tuning,adjustable,arrow', ['-M0 12H27M33 12H60M27 2V22M33 2V22', '-M17 23L43 1M36.500 1H43V7.500']),
  part('Inductor', 'coil,choke,henry', '-M0 12H12A4.500 5 0 0 1 21 12A4.500 5 0 0 1 30 12A4.500 5 0 0 1 39 12A4.500 5 0 0 1 48 12H60'),
  part('Inductor with a core', 'coil,iron,choke', ['-M0 14H12A4.500 5 0 0 1 21 14A4.500 5 0 0 1 30 14A4.500 5 0 0 1 39 14A4.500 5 0 0 1 48 14H60', '-M13 5.500H47M13 2.500H47'], { points: '0 14,60 14' }),
  part('Transformer', 'coils,voltage,isolation', ['-M0 4H20V8A5 4 0 0 1 20 16A5 4 0 0 1 20 24A5 4 0 0 1 20 32A5 4 0 0 1 20 40V44H0', '-M60 4H40V8A5 4 0 0 0 40 16A5 4 0 0 0 40 24A5 4 0 0 0 40 32A5 4 0 0 0 40 40V44H60', '-M28 6V42M32 6V42'], { points: '0 4,0 44,60 4,60 44' }, [60, 48]),
  part('Crystal', 'quartz,oscillator,resonator', ['-M0 12H22M38 12H60M22 3V21M38 3V21', '-B26 3 8 18']),
  part('Fuse', 'protection,ansi', '-M0 12H12C18 2 26 2 30 12C34 22 42 22 48 12H60'),
  made('Fuse, IEC', 'protection,box', [body('B12 6 36 12'), stroke('-M0 12H60')]),
  part('Circuit breaker', 'protection,switch', ['-M0 14H16M44 14H60M16 14C20 2 40 2 44 14'], { points: '0 14,60 14' }),

  part('Cell', 'battery,voltage,source', '-M0 12H27M33 12H60M27 2V22M33 7V17'),
  part('Battery', 'cells,voltage,source', '-M0 12H18M42 12H60M18 2V22M24 7V17M36 2V22M42 7V17M27.500 12H29M31.500 12H33'),
  round('Direct-current source', 'dc,voltage,battery,plus,minus', '', [stroke('-M21.500 14V22M17.500 18H25.500M35 18H43', { weight: 1.5 })]),
  round('Alternating-current source', 'ac,voltage,mains,sine', '', [stroke('-M19 18C22 9 27 9 30 18C33 27 38 27 41 18', { weight: 1.5 })]),
  round('Current source', 'ampere,arrow', '', [stroke('-M19 18H40M34 12L40.500 18L34 24', { weight: 1.5 })]),
  part('Ground', 'earth,zero', '-M15 0V12M1 12H29M6 17H24M11 22H19', { points: '15 0' }, [30, 24]),
  part('Chassis ground', 'frame,case,zero', '-M15 0V12M3 12H27M3 12L-1 21M15 12L11 21M27 12L23 21', { points: '15 0' }, [30, 24]),
  part('Signal ground', 'common,zero,triangle', '-M15 0V9M2 9H28L15 23Z', { points: '15 0' }, [30, 24]),
  part('Supply', 'power,vcc,positive,rail', '-M15 24V8M6 14L15 2L24 14', { points: '15 24' }, [30, 24]),

  made('Switch', 'spst,on,off,contact', [stroke('-M0 18H16M44 18H60'), stroke('-M19.600 16.700L44 4', { show: 'NOT(Sheet.1!User.On)' }), stroke('-M20.500 18H39.500', { show: 'Sheet.1!User.On' }), body(['O18 18 2.300', 'O42 18 2.300'])], { points: '0 18,60 18', user: { On: 0 }, toggle: { Closed: 'User.On' } }),
  made('Two-way switch', 'spdt,changeover,contact', [stroke('-M0 18H14M46 6H60M46 30H60M18.200 16.800L42 7.200'), body(['O16 18 2.300', 'O44 6 2.300', 'O44 30 2.300'])], { points: '0 18,60 6,60 30' }, [60, 36]),
  made('Push button', 'normally open,momentary,contact', [stroke('-M0 20H14M46 20H60M14 12H46M30 12V2M24 2H36'), body(['O16 20 2.300', 'O44 20 2.300'])], { points: '0 20,60 20' }),
  made('Closed push button', 'normally closed,momentary,break,contact', [stroke('-M0 14H14M46 14H60M14 17.500H46M30 17.500V2M24 2H36'), body(['O16 14 2.300', 'O44 14 2.300'])], { points: '0 14,60 14' }),
  part('Open contact', 'relay,normally open,ladder', '-M0 12H25M35 12H60M25 2V22M35 2V22'),
  part('Closed contact', 'relay,normally closed,ladder', '-M0 12H25M35 12H60M25 2V22M35 2V22M21 22L39 2'),
  round('Relay coil', 'electromagnet,contactor,ladder', 'K'),

  made('Diode', 'rectifier,semiconductor', [stroke(DIODE), ink(TRIANGLE)]),
  made('Zener diode', 'voltage reference,semiconductor', [stroke('-M0 12H22M38 12H60M34 2L38 5V19L42 22'), ink(TRIANGLE)]),
  made('Schottky diode', 'fast,semiconductor', [stroke('-M0 12H22M38 12H60M43 8V4H38V20H33V16'), ink(TRIANGLE)]),
  made('Light-emitting diode', 'led,lamp,semiconductor', [stroke(DIODE), ink(TRIANGLE), stroke(RAYS(true))], { margin: [0, 6, 0, 0] }),
  made('Photodiode', 'light,sensor,semiconductor', [stroke(DIODE), ink(TRIANGLE), stroke(RAYS(false))], { margin: [0, 6, 0, 0] }),
  made('Thyristor', 'scr,silicon controlled rectifier,gate', [stroke(DIODE), ink(TRIANGLE), stroke('-M38 14L48 24')], { points: '0 12,60 12,48 24' }),
  made('Bridge rectifier', 'diodes,ac to dc', [body('M30 0L60 30L30 60L0 30Z'), ink('M23 23.500L36.500 23.500L30 34Z'), stroke('-M30 12V48M22 34H38')], { points: '30 0,60 30,30 60,0 30' }, [60, 60]),
  transistor('Transistor, NPN', 'bipolar,bjt,amplifier', [RING, stroke(BASE), stroke('-M20 13V35', { weight: 2.25 }), ink('M33 36.500L25.500 35.200L28.700 29.700Z')]),
  transistor('Transistor, PNP', 'bipolar,bjt,amplifier', [RING, stroke('-M0 24H20M34 48V37L20 29M20 19L34 11V0'), stroke('-M20 13V35', { weight: 2.25 }), ink('M21 29.500L28.500 30.800L25.300 36.300Z')]),
  transistor('MOSFET, N channel', 'field effect,fet,gate', [body('O26 24 20'), stroke(FET), stroke('-M22 10V18M22 20V28M22 30V38', { weight: 1.75 }), ink('M23 24L30 20.500V27.500Z')], '0 32,34 0,34 48'),
  transistor('MOSFET, P channel', 'field effect,fet,gate', [body('O26 24 20'), stroke(FET), stroke('-M22 10V18M22 20V28M22 30V38', { weight: 1.75 }), ink('M33 24L26 20.500V27.500Z')], '0 32,34 0,34 48'),
  made('Operational amplifier', 'op amp,comparator,triangle', [body('M12 0L54 24L12 48Z'), stroke('-M0 12H12M0 36H12M54 24H66'), stroke('-M16 12H22M16 36H22M19 33V39', { weight: 1.25 })], { points: '0 12,0 36,66 24' }, [66, 48]),
  shape('Integrated circuit', `${E},ic,chip,microcontroller,pins`, [84, 84], ['B12 0 60 84', `-${[14, 28, 42, 56, 70].map((y) => `M0 ${y}H12M72 ${y}H84`).join('')}`, '-M36 0A6 6 0 0 0 48 0'], { line: 'open', keep: [12, 0, 12, 0], at: [14, 8, 56, 70], size: 10, label: 'IC', data: DATA, points: [14, 28, 42, 56, 70].map((y) => `0 ${y},84 ${y}`).join(',') }),

  round('Lamp', 'light,bulb,indicator', '', [stroke('-M17.600 5.600L42.400 30.400M42.400 5.600L17.600 30.400')]),
  round('Motor', 'rotate,drive,machine', 'M'),
  round('Generator', 'alternator,machine', 'G'),
  round('Voltmeter', 'measure,meter,volts', 'V'),
  round('Ammeter', 'measure,meter,current', 'A'),
  round('Wattmeter', 'measure,meter,power', 'W'),
  made('Loudspeaker', 'sound,audio', [body(['B14 12 10 24', 'M24 12L42 0V48L24 36Z']), stroke('-M0 18H14M0 30H14')], { points: '0 18,0 30' }, [44, 48]),
  made('Microphone', 'sound,audio', [body('O26 24 16'), stroke('-M42 6V42'), stroke('-M0 16H12.200M0 32H12.200')], { points: '0 16,0 32' }, [44, 48]),
  made('Buzzer', 'sound,alarm,bell', [body('M14 6H20A18 18 0 0 1 20 42H14Z'), stroke('-M0 16H14M0 32H14')], { points: '0 16,0 32' }, [40, 48]),
  part('Antenna', 'aerial,radio,wireless', '-M15 40V0M0 0L15 18L30 0', { points: '15 40' }, [30, 40]),
  icon('Junction', `${E},dot,connection,node`, [8, 8], '+O4 4 3.500', { fill: 'open', line: 'none', size: 9, points: '4 4' }),
  icon('Terminal', `${E},connection,contact,circle`, [10, 10], 'O5 5 4', { fill: 'paper', size: 9, points: '5 5' }),
  part('Wire crossing', 'jump,bridge,not connected', '-M0 18H12A6 6 0 0 1 24 18H36M18 0V36', { points: '0 18,36 18,18 0,18 36' }, [36, 36]),
  connector('Wire', `${E},connection,line`, { size: 9 }),
  connector('Bus', `${E},wires,thick line`, { weight: 3, size: 9 }),
]);

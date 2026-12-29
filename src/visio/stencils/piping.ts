// Plants for processes: pipes, valves, pumps, vessels and the instruments that watch them, by the usual signs of ISA and ISO.
import { connector, group, icon, lines, shape, solid, stencil, type Draw, type Extras, type Part, type Shape, type Size } from './build.ts';

const P = 'piping,process,plant,p&id', DATA = { Tag: '', Description: '', Size: '', Material: '', Manufacturer: '', Model: '' } as const, TEXT: Extras = { size: 9, data: DATA };
const BOW = 'M0 6L36 26V6L0 26Z', TIE: Size = [36, 32], ENDS = '0 16,36 16';
const valve = (name: string, words: string, parts: Draw | readonly Part[], more: Extras = {}, of: Size = TIE): Shape => icon(name, `${P},valve,${words}`, of, parts, { ...TEXT, points: ENDS, ...more });
// With something on top that moves it. All is lower by 18 then.
const driven = (name: string, words: string, parts: readonly Part[]): Shape => valve(name, `actuator,automatic,${words}`, [lines('-M18 34V18'), { draw: 'M0 24L36 44V24L0 44Z' }, ...parts], { points: '0 34,36 34' }, [36, 46]);
const box = (label: string): Part => ({ box: [9, 0, 18, 18], draw: 'B0 0 18 18', label, size: 10, inset: 0 });
const unit = (name: string, words: string, of: Size, parts: Draw | readonly Part[], points: string, more: Extras = {}): Shape => icon(name, `${P},equipment,${words}`, of, parts, { ...TEXT, points, ...more });
const vessel = (name: string, words: string, of: Size, draw: Draw, keep: readonly [number, number, number, number], more: Extras = {}): Shape => shape(name, `${P},equipment,vessel,tank,${words}`, of, draw, { ...TEXT, keep, ...more });
const instrument = (name: string, words: string, draw: Draw): Shape => icon(name, `${P},instrument,measure,control,indicator,${words}`, [36, 36], draw, { ...TEXT, at: [2, 2, 32, 32], inset: 0, label: 'PI\n101', data: { Tag: '101', Kind: 'PI', Description: '', Range: '' } });
const CIRCLE = 'O18 18 17.500';

export default stencil('piping', [
  valve('Valve', 'gate,shut-off', BOW),
  valve('Globe valve', 'regulate,throttle', [{ draw: BOW }, solid('O18 16 5')]),
  valve('Ball valve', 'shut-off,quarter turn', [{ draw: BOW }, { draw: 'O18 16 6' }]),
  valve('Closed valve', 'normally closed,filled', [{ fill: 'line', draw: BOW }]),
  valve('Butterfly valve', 'disk,quarter turn', [lines('-M4 26L32 6M4 4V28M32 4V28', { line: 'open' }), solid('O18 16 3.500', { fill: 'open' })], { draw: '+B0 0 36 32', fill: 'none', line: 'none' }),
  valve('Check valve', 'non-return,one way', [lines('-M4 4V28M32 4V28M4 26L32 6', { line: 'open' }), solid('M32 6L22.500 8L27.200 14.500Z', { fill: 'open' })], { draw: '+B0 0 36 32', fill: 'none', line: 'none' }),
  valve('Needle valve', 'fine,regulate', [{ draw: BOW }, solid('M15 2H21L18 16Z')]),
  valve('Plug valve', 'quarter turn,diamond', [{ draw: BOW }, { draw: 'M18 9L24 16L18 23L12 16Z' }]),
  valve('Three-way valve', 'mix,divert', ['M0 6L36 26V6L0 26Z', 'M18 16L8 34H28Z'], { points: `${ENDS},18 34` }, [36, 34]),
  valve('Angle valve', 'corner,ninety degrees', ['M14 14L34 4V24Z', 'M14 14L4 34H24Z'], { points: '34 14,14 34' }, [36, 36]),
  valve('Hand valve', 'manual,wheel,lever', ['-M18 26V6M8 6H28', 'M0 16L36 36V16L0 36Z'], { points: '0 26,36 26' }, [36, 38]),
  driven('Control valve', 'diaphragm,pneumatic,regulate', [{ draw: 'M6 18A12 14 0 0 1 30 18Z' }]),
  driven('Solenoid valve', 'electric,magnet', [box('S')]),
  driven('Motor valve', 'electric,drive', [{ ...box('M'), draw: 'O9 9 9' }]),
  driven('Piston valve', 'cylinder,hydraulic,pneumatic', [{ draw: 'B9 0 18 18' }, lines('-M9 7H27')]),
  valve('Relief valve', 'safety,pressure,spring', [{ draw: ['M14 20L34 10V30Z', 'M14 20L4 40H24Z'] }, lines('-M14 20V0M9 6L19 2M9 11L19 7')], { points: '34 20,14 40' }, [36, 42]),
  valve('Pressure regulator', 'reduce,self-acting', [{ draw: 'M0 18L36 38V18L0 38Z' }, { draw: 'M7 12A11 12 0 0 1 29 12Z' }, lines('-M18 28V12M29 8H36V20')], { points: '0 28,36 28' }, [38, 40]),

  unit('Centrifugal pump', 'pump,rotate,liquid', [48, 46], [{ draw: 'M12 34L4 46H40L32 34Z' }, { draw: 'O22 20 19.500' }, { draw: 'M22 0.500H46V10H38.700' }, solid('O22 20 3')], '0 20,46 5'),
  unit('Pump', 'liquid,iso,triangle', [40, 40], [lines('-M10.500 2.900L39.500 20L10.500 37.100')], '0 20,40 20', { draw: 'O20 20 19.500' }),
  unit('Displacement pump', 'pump,gear,positive', [48, 40], [{ draw: 'B0 0 48 40 20' }, { fill: 'soft', draw: ['O16 20 10', 'O32 20 10'] }], '0 20,48 20,24 0'),
  unit('Compressor', 'gas,pressure', [54, 48], 'M0 0L54 12V36L0 48Z', '0 24,54 24,27 6,27 42'),
  unit('Turbine', 'expander,gas,steam', [54, 48], 'M0 12L54 0V48L0 36Z', '0 24,54 24,27 6,27 42'),
  unit('Fan', 'blower,air,ventilator', [40, 40], [{ fill: 'soft', draw: ['M20 20C12 12 14 4 20 4C26 4 28 12 20 20Z', 'M20 20C24 9 33 9 34.500 15C36 21 29 24 20 20Z', 'M20 20C31 23 32 32 27 35C21 37 17 30 20 20Z', 'M20 20C16 31 7 31 5.500 25C4 19 11 16 20 20Z'] }, solid('O20 20 2.500')], '0 20,40 20,20 0,20 40', { draw: 'O20 20 19.500' }),
  unit('Electric motor', 'drive,machine', [36, 36], CIRCLE, '18 0,36 18,18 36,0 18', { at: [2, 2, 32, 32], size: 14, label: 'M' }),
  unit('Heat exchanger', 'cooler,heater,transfer', [48, 40], [lines('-M0 20H12L18 9L26 31L32 20H48')], '0 20,48 20,24 0,24 40', { draw: 'O24 20 19.500' }),
  unit('Shell and tube exchanger', 'cooler,heater,condenser', [96, 42], ['M16 6H80A16 15 0 0 1 80 36H16A16 15 0 0 1 16 6Z', '-M16 6V36M80 6V36M16 13.500H80M16 21H80M16 28.500H80M8 8.500V0M8 33.500V42M26 6V0M70 36V42'], '8 0,8 42,26 0,70 42'),
  unit('Furnace', 'fired heater,boiler,burner', [48, 66], ['M0 66V28L14 16V0H34V16L48 28V66Z', '-M0 48H12L18 36L30 60L36 48H48'], '0 48,48 48,24 66'),
  unit('Cooling tower', 'water,evaporate', [60, 60], ['M6 0H54C44 20 46 40 60 60H0C14 40 16 20 6 0Z', '-M12.500 20H47.500'], '30 0,58 54,2 54'),

  vessel('Vertical vessel', 'drum,pressure,upright', [48, 96], 'M0 14A24 14 0 0 1 48 14V82A24 14 0 0 1 0 82Z', [0, 14, 0, 14], { points: '24 0,48 26,48 70,24 96,0 26,0 70' }),
  vessel('Lying vessel', 'drum,pressure,horizontal', [96, 42], 'M14 0H82A14 21 0 0 1 82 42H14A14 21 0 0 1 14 0Z', [14, 0, 14, 0], { points: '26 0,70 0,96 21,26 42,70 42,0 21' }),
  vessel('Open tank', 'basin,pit', [72, 54], ['+B0 0 72 54', '-M0 0V54H72V0', '-M0 12H72'], [0, 14, 0, 0], { points: '0 27,72 27,36 54' }),
  vessel('Closed tank', 'storage,roof,cone', [72, 72], ['M0 14L36 0L72 14V72H0Z', '-M0 14H72'], [0, 14, 0, 0], { points: '36 0,72 30,72 64,0 30,0 64' }),
  vessel('Sphere', 'gas,storage,ball', [66, 72], ['O33 33 33', '-M10 56L4 72M56 56L62 72M33 66V72'], [0, 0, 0, 0], { square: true, points: '33 0,66 33,0 33,33 66' }),
  vessel('Silo', 'hopper,solids,bulk', [48, 84], 'M0 0H48V56L30 84H18L0 56Z', [0, 0, 0, 28], { points: '24 0,24 84' }),
  vessel('Column', 'distillation,tower,trays', [42, 132], ['M0 12A21 12 0 0 1 42 12V120A21 12 0 0 1 0 120Z', `-${[26, 42, 58, 74, 90, 106].map((y, i) => (i % 2 ? `M8 ${y}H42` : `M0 ${y}H34`)).join('')}`], [0, 12, 0, 12], { at: [0, 134, 42, 20], points: '21 0,42 34,42 98,21 132,0 66', margin: [0, 0, 0, 20] }),
  vessel('Packed column', 'tower,packing,absorber', [42, 132], ['M0 12A21 12 0 0 1 42 12V120A21 12 0 0 1 0 120Z', '-M0 28H42V60H0M0 28L42 60M42 28L0 60M0 72H42V104H0M0 72L42 104M42 72L0 104'], [0, 12, 0, 12], { at: [0, 134, 42, 20], points: '21 0,42 20,42 114,21 132,0 66', margin: [0, 0, 0, 20] }),
  unit('Stirred reactor', 'vessel,agitator,mixer,jacket', [60, 90], [{ draw: 'M4 34A26 14 0 0 1 56 34V72A26 14 0 0 1 4 72Z' }, { draw: 'O30 9 8.500' }, lines('-M30 17.500V66'), solid('M30 66C36 60 46 60 46 66C46 72 36 72 30 66C24 60 14 60 14 66C14 72 24 72 30 66Z')], '4 40,56 40,30 86'),
  unit('Filter', 'strainer,separate', [48, 48], ['B0 0 48 48', '-M0 48L48 0'], '0 24,48 24', {}),
  unit('Strainer', 'filter,y', [48, 36], ['-M0 10H48', 'M14 10L30 34L38 29L26 10Z', '-M18.500 17L32 14'], '0 10,48 10', { fill: 'fill' }),
  unit('Cyclone', 'separator,dust,gas', [48, 78], ['M6 12H42V36L28 78H20L6 36Z', 'M0 14H6V26H0Z', '-M18 24V0H30V24'], '0 20,24 0,24 78'),
  unit('Conveyor', 'belt,transport,solids', [96, 20], [{ draw: 'B0 0 96 20 10' }, { fill: 'soft', draw: ['O10 10 6', 'O86 10 6'] }], '10 0,86 0'),
  unit('Mixer', 'static,blend,in line', [66, 24], ['B0 0 66 24', '-M0 24L16.500 0L33 24L49.500 0L66 24'], '0 12,66 12'),

  instrument('Local instrument', 'field,gauge', CIRCLE),
  instrument('Panel instrument', 'control room,line', [CIRCLE, '-M0.500 18H35.500']),
  instrument('Hidden instrument', 'behind the panel,dashed line', [CIRCLE, '-M0.500 18H5M9 18H14M18 18H22M26 18H30M33 18H35.500']),
  instrument('Shared display', 'dcs,control system,square', ['B0.500 0.500 35 35', '-O18 18 17.500', '-M0.500 18H35.500']),
  instrument('Programmable controller', 'plc,logic,diamond', ['B0.500 0.500 35 35', '-M18 0.500L35.500 18L18 35.500L0.500 18Z', '-M0.500 18H35.500']),
  instrument('Computer function', 'hexagon', ['M9 0.500H27L35.500 18L27 35.500H9L0.500 18Z', '-M0.500 18H35.500']),
  unit('Orifice plate', 'flow,measure,restriction', [24, 30], '-M0 15H24M9 3V27M15 3V27', '0 15,24 15', { fill: 'none' }),
  unit('Flow meter', 'measure,turbine,rotor', [36, 36], ['B0.500 0.500 35 35', '-M7 7L29 29M29 7L7 29'], '0 18,36 18'),

  connector('Pipe', `${P},main,line,flow`, { weight: 2.5, size: 9, data: { Tag: '', Size: '', Material: '', Medium: '' } }),
  connector('Pipe with a direction', `${P},main,line,flow,arrow`, { weight: 2.5, end: 4, endSize: 1, size: 9, data: { Tag: '', Size: '', Material: '', Medium: '' } }),
  connector('Small pipe', `${P},minor,secondary,line`, { size: 9 }),
  connector('Electric signal', `${P},instrument line,dashed`, { dash: 2, size: 9 }),
  connector('Data link', `${P},instrument line,software,dotted`, { dash: 3, size: 9 }),
  connector('Heated pipe', `${P},traced,insulated,double line`, { weight: 4, cells: { CompoundType: 1 }, size: 9 }),
  icon('Reducer', `${P},fitting,size change`, [24, 28], 'M0 0L24 7V21L0 28Z', { ...TEXT, points: '0 14,24 14' }),
  icon('Flange', `${P},fitting,joint,connection`, [12, 28], '-M4 0V28M8 0V28', { ...TEXT, fill: 'none', points: '4 14,8 14' }),
  icon('Cap', `${P},fitting,end,closed`, [14, 28], 'M0 0C18 0 18 28 0 28Z', { ...TEXT, points: '0 14' }),
  icon('Vent', `${P},open end,exhaust,air`, [28, 28], '-M14 28V10M0 14A14 14 0 0 1 28 14', { ...TEXT, fill: 'none', points: '14 28' }),
  icon('Drain', `${P},funnel,waste`, [28, 28], 'M0 0H28L17 14V28H11V14Z', { ...TEXT, points: '14 0,14 28' }),
  icon('Flow arrow', `${P},direction`, [20, 16], '+M0 0L20 8L0 16Z', { ...TEXT, fill: 'open', line: 'none', points: '0 8,20 8' }),
  group('Equipment label', `${P},tag,name,number`, [96, 40], [lines('-M0 18H96')], { size: 9, draw: 'B0 0 96 40', fill: 'paper', keep: [0, 18, 0, 0], at: [0, 0, 96, 18], bold: true, label: '{=Prop.Tag}', data: { Tag: 'P-101', Description: '' }, points: '' }),
  shape('Off-page pipe', `${P},connector,continues,another sheet`, [84, 24], 'M0 0H70L84 12L70 24H0Z', { size: 9, keep: [0, 0, 14, 0], at: [0, 0, 76, 24], label: 'To sheet 2', points: '0 12,84 12' }),
]);

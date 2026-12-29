// Business processes in BPMN 2.0: tasks, gateways, data, pools and flows. Its events have a stencil of their own.
import { connector, group, icon, lines, shape, solid, stencil, type Draw, type Extras, type Part, type Shape, type Size } from './build.ts';
import { container, list, PLAIN, type Frame } from './frame.ts';

const B = 'bpmn,business process', BOX: Size = [108, 60];

// ---- activities ----

const REPEATS = 'nothing;loop;in parallel;one by one;compensation';
const at = (one: string): string => `STRSAME(Sheet.1!Prop.Marker,"${one}")`;
// `x`: where the middle of the marker is, which leaves room for the plus of a subprocess.
const markers = (x: number): readonly Part[] => [
  lines({ path: `-M${x - 1.5} 56A4.500 4.500 0 1 1 ${x + 2} 55.700M${x - 1.5} 56V52.200M${x - 1.5} 56H${x - 5.300}`, pin: 'b' }, { show: at('loop') }),
  lines({ path: `-M${x - 3.5} 47.500V56M${x} 47.500V56M${x + 3.5} 47.500V56`, pin: 'b' }, { show: at('in parallel'), weight: 1.5 }),
  lines({ path: `-M${x - 4.5} 48.500H${x + 4.5}M${x - 4.5} 52H${x + 4.5}M${x - 4.5} 55.500H${x + 4.5}`, pin: 'b' }, { show: at('one by one'), weight: 1.5 }),
  { draw: { path: `M${x} 47.500V56L${x - 5} 51.750ZM${x + 5} 47.500V56L${x} 51.750Z`, pin: 'b' }, fill: 'paper', show: at('compensation') },
];
const activity: Extras = { round: 8, size: 10, data: { Marker: ['nothing', REPEATS], Owner: '', Cost: 0, Duration: '' }, choose: 'Marker' };
const task = (name: string, words: string, marks: readonly Part[] = [], more: Extras = {}): Shape => group(name, `${B},activity,step,work,${words}`, BOX, [...marks, ...markers(54)], { ...activity, draw: 'B0 0 108 60', at: [0, 6, 108, 48], label: 'Task', ...more });
const mark = (draw: Draw, more: Part = {}): Part => ({ box: [6, 5, 18, 16], pin: 'tl', fill: 'paper', draw, ...more });
const PLUS: readonly Part[] = [lines([{ path: '-B48.500 47 11 11', pin: 'b' }, { path: '-M54 49.500V55.500M51 52.500H57', pin: 'b' }])];

// ---- gateways ----

const gateway = (name: string, words: string, parts: readonly Part[]): Shape => icon(name, `${B},gateway,decision,branch,merge,diamond,${words}`, [48, 48], parts, { draw: 'M24 0L48 24L24 48L0 24Z', size: 9 });
const CROSS = 'M20.500 12H27.500V20.500H36V27.500H27.500V36H20.500V27.500H12V20.500H20.500Z';

// ---- data and pools ----

const PAGE = ['M0 0H27L36 9V48H0Z', '-M27 0V9H36'], paper = (name: string, words: string, parts: readonly Part[]): Shape => icon(name, `${B},data,document,information,${words}`, [36, 48], parts, { draw: PAGE, size: 9, round: 0 });
const POOL: Frame = { high: 24, label: 'Participant', points: '', head: { fill: 'soft' }, about: { msvSDListRequiredCategories: 'Swimlane', msvSDContainerRequiredCategories: 'Swimlane', msvShapeCategories: 'DoNotContain' } };
const LANE: Frame = { high: 24, label: 'Role', data: { Function: '' }, points: '', about: { msvShapeCategories: 'Swimlane;DoNotContain' } };

export default stencil('bpmn', [
  task('Task', 'plain'),
  task('User task', 'person,form', [mark(['O9 4 3.500', 'M2 15.500C2 10.500 5 8.500 9 8.500C13 8.500 16 10.500 16 15.500Z'])]),
  task('Manual task', 'hand,by hand', [mark('M1 7C1 4 3 2 6 2H11C13 2 13 4.500 11 4.500H8.500H15.500C17.500 4.500 17.500 7 15.500 7H16C17.800 7 17.800 9.400 16 9.400H15C16.600 9.400 16.600 11.800 15 11.800H14C15.400 11.800 15.400 14 14 14H6C3 14 1 12 1 9Z')]),
  task('Service task', 'automatic,gear,system', [mark(['M8 0.500H10L10.700 2.600L12.700 3.500L14.700 2.500L16.200 4L15.200 6L16 8L18 8.700V10.300L16 11L15.200 13L16.200 14.700L14.700 16.200L12.700 15.300L10.700 16H7.300L5.300 15.300L3.300 16.200L1.800 14.700L2.800 13L2 11L0 10.300V8.700L2 8L2.800 6L1.800 4L3.300 2.500L5.300 3.500L7.300 2.600Z', '-O9 9.300 3'])]),
  task('Script task', 'code,automatic', [mark(['M4 1H16C13 4 13 6 14.500 8.500C15.500 11 15 13 12.500 15.500H1C4 12.500 4 10.500 2.500 8C1.500 5.500 2 3.500 4 1Z', '-M5.500 4.500H11.500M6 8H12M7 11.500H12.500'])]),
  task('Business rule task', 'table,decision', [mark(['B1 2 16 13', '-M1 6H17M1 10.500H17M6 6V15']), { box: [7, 7, 16, 4], pin: 'tl', fill: 'line', line: 'none', draw: 'B0 0 16 4' }]),
  task('Send task', 'message,envelope,filled', [mark(['M0.500 2.500H17.500L9 9Z', 'M0.500 4.800L9 11.200L17.500 4.800V14.500H0.500Z'], { fill: 'line', line: 'none' })]),
  task('Receive task', 'message,envelope,wait', [mark(['B0.500 2.500 17 12', '-M0.500 2.500L9 9L17.500 2.500'])]),
  group('Subprocess', `${B},activity,collapsed,plus,details`, BOX, [...PLUS, ...markers(68)], { ...activity, draw: 'B0 0 108 60', at: [0, 4, 108, 42], label: 'Subprocess' }),
  container('Open subprocess', `${B},activity,expanded`, [216, 132], { round: 8, head: { ...PLAIN, align: 'center' }, label: 'Subprocess' }),
  container('Event subprocess', `${B},activity,expanded,dotted`, [216, 132], { round: 8, dash: 3, head: { ...PLAIN, align: 'center' }, label: 'Event subprocess' }),
  container('Transaction', `${B},activity,double line,all or nothing`, [216, 132], { round: 8, keep: [4, 22, 4, 4], more: [{ box: [3, 3, 210, 126], fill: 'none', round: 6, draw: '-B0 0 210 126' }], head: { ...PLAIN, align: 'center' }, label: 'Transaction' }),
  task('Call activity', 'reuse,global,thick', [], { weight: 3, label: 'Call activity' }),

  gateway('Exclusive gateway', 'one of them,xor,cross', [solid('M15.500 14H20L24 20L28 14H32.500L26.300 24L32.500 34H28L24 28L20 34H15.500L21.700 24Z')]),
  shape('Exclusive gateway without a mark', `${B},gateway,decision,branch,xor,plain`, [48, 48], 'M24 0L48 24L24 48L0 24Z', { square: true, at: 'below', size: 9, round: 0 }),
  gateway('Parallel gateway', 'all of them,and,plus', [solid(CROSS)]),
  gateway('Inclusive gateway', 'some of them,or,circle', [lines('-O24 24 10.500', { weight: 2.5 })]),
  gateway('Complex gateway', 'rule,star', [lines('-M24 11.500V36.500M11.500 24H36.500M15.200 15.200L32.800 32.800M32.800 15.200L15.200 32.800', { weight: 2.75 })]),
  gateway('Event gateway', 'whichever comes first,wait', [lines(['-O24 24 13', '-O24 24 10.500', '-M24 17.500L30.200 22L27.800 29.300H20.200L17.800 22Z'])]),
  gateway('Event gateway that starts', 'instantiate', [lines(['-O24 24 13', '-M24 16.500L31.100 21.700L28.400 30.100H19.600L16.900 21.700Z'])]),
  gateway('Parallel event gateway that starts', 'instantiate,all of them', [lines(['-O24 24 13', '-M22 16.500H26V22H31.500V26H26V31.500H22V26H16.500V22H22Z'])]),

  paper('Data object', 'file,form', []),
  paper('Data collection', 'files,many', [lines('-M14.500 37V45M18 37V45M21.500 37V45', { weight: 1.5 })]),
  paper('Data input', 'arrow', [{ fill: 'paper', draw: 'M5 9H12V5.500L18.500 11.500L12 17.500V14H5Z' }]),
  paper('Data output', 'arrow,filled', [solid('M5 9H12V5.500L18.500 11.500L12 17.500V14H5Z')]),
  icon('Data store', `${B},database,storage,cylinder`, [54, 48], ['M0 8A27 8 0 0 1 54 8V40A27 8 0 0 1 0 40Z', '-M0 8A27 8 0 0 0 54 8M0 12.500A27 8 0 0 0 54 12.500M0 17A27 8 0 0 0 54 17'], { size: 9 }),
  icon('Message', `${B},envelope,letter`, [42, 28], ['B0 0 42 28', '-M0 0L21 16L42 0'], { fill: 'paper', size: 9 }),
  icon('Conversation', `${B},communication,hexagon`, [54, 46], 'M13.500 0H40.500L54 23L40.500 46H13.500L0 23Z', { size: 9, round: 0 }),
  shape('Annotation', `${B},text,comment,bracket,note`, [108, 36], '-M10 0H0V36H10', { fill: 'none', keep: [10, 0, 0, 0], align: 'left', size: 9, points: '0 18', label: 'Annotation' }),
  container('Group', `${B},category,dash-dot,around`, [180, 120], { dash: 4, round: 8, high: 20, head: { ...PLAIN, align: 'center' }, label: 'Group' }),
  list('Pool', `${B},participant,swimlane,organization`, [396, 156], 2, { ...POOL, side: 'left' }),
  list('Upright pool', `${B},participant,swimlane,organization,vertical`, [180, 324], 0, POOL),
  shape('Closed pool', `${B},participant,black box,external,organization`, [396, 36], 'B0 0 396 36', { bold: true, size: 10, label: 'Participant', points: '49.500 0,99 0,148.500 0,198 0,247.500 0,297 0,346.500 0,49.500 36,99 36,148.500 36,198 36,247.500 36,297 36,346.500 36' }),
  container('Lane', `${B},swimlane,role,department`, [372, 78], { ...LANE, side: 'left' }),
  container('Upright lane', `${B},swimlane,role,department,vertical`, [90, 300], LANE),

  connector('Sequence flow', `${B},arrow,then,order`, { end: 4, size: 9 }),
  connector('Default flow', `${B},arrow,otherwise,slash`, { begin: 23, end: 4, size: 9 }),
  connector('Conditional flow', `${B},arrow,if,diamond`, { begin: 22, end: 4, size: 9 }),
  connector('Message flow', `${B},dashed,between pools,circle`, { begin: 20, end: 16, dash: 2, size: 9 }),
  connector('Association', `${B},dotted,data,annotation`, { dash: 3, size: 9 }),
  connector('Data association', `${B},dotted,arrow`, { dash: 3, end: 12, size: 9 }),
]);

// Screens of phones and tablets, and what is on them.
import { group, icon, lines, shape, solid, stencil, type Box, type Draw, type Extras, type Part, type Shape, type Size } from './build.ts';
import { container, PLAIN } from './frame.ts';

const W = 'wireframe,mobile,phone,app,mockup,ui', WIDE = 180, TEXT: Extras = { size: 9, align: 'left', points: '' }, HOLLOW: Part = { fill: 'none', line: 'none' };
const text = (box: Box, label: string, more: Part = {}): Part => ({ ...HOLLOW, box, label, size: 9, align: 'left', inset: 2, ...more });
const made = (name: string, words: string, of: Size, parts: readonly Part[], more: Extras = {}): Shape => group(name, `${W},${words}`, of, parts, { ...TEXT, draw: `B0 0 ${of[0]} ${of[1]}`, fill: 'paper', ...more });
const control = (name: string, words: string, of: Size, draw: Draw, more: Extras = {}): Shape => shape(name, `${W},${words}`, of, draw, { ...TEXT, fill: 'paper', ...more });
// What the screen of a device has around it is part of the container; its heading is where the bar with the time is.
const device = (name: string, words: string, [w, h]: Size, r: number, edge: number, bars: readonly Part[]): Shape => container(name, `${W},device,frame,${words}`, [w, h], {
  high: edge + 16, keep: [r, edge + 16, r, r], draw: `B0 0 ${w} ${h} ${r}`, fill: 'open', line: 'none', points: '', label: '12:00', about: { msvSDContainerMargin: 0.1 }, more: [{ fill: 'paper', line: 'none', box: [edge, edge, w - 2 * edge, h - 2 * edge], round: r - edge, draw: `B0 0 ${w - 2 * edge} ${h - 2 * edge}` }, ...bars],
  head: { ...PLAIN, box: [edge + 12, edge, w - 2 * edge - 24, 16], size: 8, inset: 0 },
});
const battery = (x: number, y: number): Part => solid([{ path: `B${x} ${y} 13 6.500 1.500`, pin: 'tr' }, { path: `B${x + 13.700} ${y + 2} 1.300 2.500`, pin: 'tr' }, { path: `M${x - 13} ${y + 6.500}V${y + 4.500}H${x - 11.500}V${y + 6.500}ZM${x - 10.500} ${y + 6.500}V${y + 2.500}H${x - 9} V${y + 6.500}ZM${x - 8} ${y + 6.500}V${y}H${x - 6.500}V${y + 6.500}Z`, pin: 'tr' }], { fill: 'open' });
const chevron = (x: number, y: number): Part => lines({ path: `-M${x} ${y - 4}L${x + 4} ${y}L${x} ${y + 4}`, pin: 'r' }, { line: 'gray', weight: 1.5 });
const ON = 'Sheet.1!User.On', KEYS = ['QWERTYUIOP', 'ASDFGHJKL', 'ZXCVBNM'];
const keys: readonly Part[] = KEYS.flatMap((row, y) => [...row].map((label, x): Part => ({ box: [2 + (WIDE - 4 - row.length * 17.600) / 2 + x * 17.600 + 1, 4 + y * 22, 15.600, 19], fill: 'paper', line: 'none', round: 2.5, draw: 'B0 0 15.600 19', label, size: 9, inset: 0 })));
const special: readonly Part[] = ([[3, 48, 23, '⇧'], [154, 48, 23, '⌫'], [3, 70, 36, '123'], [42, 70, 96, 'space'], [141, 70, 36, 'return']] as const).map(([x, y, w, label]): Part => ({ box: [x, y, w, 19], fill: label === 'space' ? 'paper' : 'gray', line: 'none', round: 2.5, ...(label !== 'space' && { text: 'on' }), draw: `B0 0 ${w} 19`, label, size: 8, inset: 0 }));
const fingertip = (name: string, words: string, of: Size, arrows: Draw, x: number, y: number): Shape => icon(name, `${W},gesture,finger,touch,${words}`, of, [{ fill: 'accent', line: 'none', draw: `O${x} ${y} 9`, cells: { FillForegndTrans: 0.45 } }, lines(arrows, { line: 'accent', weight: 1.75 })], { size: 9, points: '' });

export default stencil('wireframe-phone', [
  device('Phone', 'smartphone,screen', [192, 396], 22, 6, [solid({ path: 'O96 14 2.500', pin: 't' }, { fill: 'open' }), battery(160, 12), solid({ path: 'B66 382 60 3 1.500', pin: 'b' }, { fill: 'open' })]),
  device('Lying phone', 'smartphone,screen,landscape', [396, 192], 22, 6, [battery(364, 12), solid({ path: 'B148 178 100 3 1.500', pin: 'b' }, { fill: 'open' })]),
  device('Tablet', 'pad,screen', [360, 480], 18, 12, [battery(322, 18)]),
  made('Title bar', 'header,navigation,back,app bar', [WIDE, 32], [lines('-M14 11L9 16L14 21', { weight: 1.75 }), solid([{ path: 'O158 16 1.500', pin: 'r' }, { path: 'O163.500 16 1.500', pin: 'r' }, { path: 'O169 16 1.500', pin: 'r' }])], { fill: 'fill', keep: [22, 0, 26, 0], at: [24, 0, 130, 32], bold: true, size: 11, align: 'center', label: 'Title' }),
  made('Tab bar', 'bottom,navigation', [WIDE, 40], [
    ...['Home', 'Search', 'Chat', 'Me'].map((label, i): Part => ({ ...HOLLOW, box: [i * 45, 24, 45, 14], label, size: 7, inset: 0, ...(i === 0 && { text: 'accent', bold: true }) })),
    lines('-M15 14L22.500 7L30 14M17.500 12.500V21H27.500V12.500', { line: 'accent', weight: 1.5 }), lines(['-O66 13 5.500', '-M70 17L74 21M105 8H120V18H111L107.500 21.500V18H105ZM150.500 21A7 6.500 0 0 1 164.500 21', '-O157.500 10.500 3.500'], { weight: 1.5, line: 'gray' }),
  ], { fill: 'fill' }),
  control('Button', 'full width,action', [160, 30], 'B0 0 160 30', { fill: 'accent', line: 'none', text: 'on', round: 8, align: 'center', bold: true, size: 11, label: 'Button' }),
  control('Outlined button', 'secondary,action', [160, 30], 'B0 0 160 30', { line: 'accent', text: 'accent', round: 8, align: 'center', size: 11, label: 'Button' }),
  icon('Round button', `${W},floating,add,plus,action`, [36, 36], [lines('-M18 11V25M11 18H25', { line: 'white', weight: 2.5 })], { draw: '+O18 18 18', fill: 'accent', line: 'none', size: 9, points: '' }),
  made('List row', 'item,text,arrow', [WIDE, 32], [chevron(164, 16), lines('-M12 32H180', { line: 'gray', weight: 0.5 })], { line: 'none', draw: '+B0 0 180 32', keep: [12, 0, 22, 0], at: [8, 0, 148, 32], label: 'Row' }),
  made('List row with a picture', 'item,avatar,two lines', [WIDE, 44], [{ fill: 'pale', line: 'none', draw: { path: 'O26 22 14', pin: 'l' } }, { fill: 'gray', line: 'none', draw: [{ path: 'O26 18.500 4.500', pin: 'l' }, { path: 'M17.500 31A8.500 7 0 0 1 34.500 31C30 35.500 22 35.500 17.500 31Z', pin: 'l' }] }, chevron(164, 22), lines('-M48 44H180', { line: 'gray', weight: 0.5 })], { line: 'none', draw: '+B0 0 180 44', keep: [48, 0, 22, 0], at: [44, 0, 114, 44], label: '#Title\nWhat it is about' }),
  made('Setting', 'switch,toggle,row,on,off', [WIDE, 32], [
    { box: [140, 8, 28, 16], pin: 'r', fill: `=IF(${ON},THEMEVAL("AccentColor2",RGB(60,157,107)),RGB(138,151,168))`, line: 'none', round: 8, draw: 'B0 0 28 16' }, { box: [142, 10, 12, 12], pin: 'r', fill: 'white', line: 'none', draw: 'O6 6 6', cells: { PinX: `=Sheet.1!Width-(0.4444-IF(${ON},0.1667,0))*Sheet.1!User.Fix` } }, lines('-M12 32H180', { line: 'gray', weight: 0.5 }),
  ], { line: 'none', draw: '+B0 0 180 32', keep: [12, 0, 44, 0], at: [8, 0, 128, 32], label: 'Setting', user: { On: 1 }, toggle: { On: 'User.On' } }),
  made('Search bar', 'find,magnifier,input', [164, 26], [lines(['-O14 12 4.500', '-M17.200 15.200L21 19'], { line: 'gray', weight: 1.5 })], { fill: 'pale', line: 'none', round: 8, keep: [24, 0, 0, 0], at: [22, 0, 142, 26], label: 'Search' }),
  control('Input', 'text field,entry,form', [164, 30], 'B0 0 164 30', { round: 6, inset: 6, label: 'Text' }),
  made('Choice of three', 'segmented control,tabs,filter', [164, 24], [{ box: [2, 2, 53.300, 20], fill: 'paper', line: 'none', round: 5, draw: 'B0 0 53.300 20', label: '#First', size: 9, inset: 0 }, ...['Second', 'Third'].map((label, i) => text([54.670 * (i + 1), 0, 54.670, 24], label, { align: 'center', inset: 0 }))], { fill: 'pale', line: 'none', round: 7 }),
  made('Question', 'alert,dialog,message,popup', [148, 90], [lines('-M0 64H148M74 64V90', { line: 'gray', weight: 0.5 }), text([0, 64, 74, 26], 'Cancel', { align: 'center', text: 'accent' }), text([74, 64, 74, 26], '#OK', { align: 'center', text: 'accent' })], { round: 10, keep: [0, 0, 0, 26], at: [6, 4, 136, 58], align: 'center', label: '#Title\nAre you sure?' }),
  made('Sheet', 'bottom,action sheet,menu,choices', [WIDE, 116], [solid({ path: 'B74 6 32 3 1.500', pin: 't' }, { fill: 'gray' }), ...['First', 'Second', 'Third'].map((label, i) => text([12, 16 + i * 32, 156, 32], label, { size: 10 })), lines('-M12 48H168M12 80H168', { line: 'gray', weight: 0.5 })], { draw: 'M0 116V12A12 12 0 0 1 12 0H168A12 12 0 0 1 180 12V116Z', keep: [12, 14, 12, 0] }),
  control('Brief message', 'snackbar,toast,notification', [164, 28], '+B0 0 164 28', { fill: 'open', line: 'none', text: 'on', round: 6, inset: 8, label: 'It is saved.' }),
  made('Notification', 'push,banner,message', [164, 44], [{ fill: 'accent', line: 'none', draw: { path: 'B10 10 24 24 6', pin: 'l' } }], { round: 10, keep: [40, 0, 0, 0], at: [38, 0, 126, 44], label: '#App\nSomething has happened' }),
  made('Card', 'picture,teaser', [164, 128], [{ box: [0, 0, 164, 78], fill: 'fill', draw: 'M0 78V8A8 8 0 0 1 8 0H156A8 8 0 0 1 164 8V78Z', keep: [8, 8, 8, 0] }, lines('-M2 2L164 78M162 2L0 78', { line: 'gray' })], { round: 8, keep: [8, 8, 8, 50], at: [4, 80, 156, 46], label: '#Title\nWhat it is about' }),
  made('Picture grid', 'photos,gallery', [WIDE, 119], Array.from({ length: 6 }, (_, i): Part => ({ box: [(i % 3) * 61, Math.floor(i / 3) * 61, 58, 58], fill: 'fill', line: 'gray', draw: ['B0 0 58 58', '-M0 0L58 58M58 0L0 58'] })), { draw: '+B0 0 180 119', fill: 'none', line: 'none' }),
  control('Received message', 'chat,bubble,left', [120, 34], '+M10 0H110A10 10 0 0 1 120 10V24A10 10 0 0 1 110 34H0C4 31 0 28 0 24V10A10 10 0 0 1 10 0Z', { fill: 'pale', line: 'none', text: '#1F2D42', keep: [10, 10, 10, 10], inset: 6, label: 'Hello!' }),
  control('Sent message', 'chat,bubble,right', [120, 34], '+M110 0H10A10 10 0 0 0 0 10V24A10 10 0 0 0 10 34H120C116 31 120 28 120 24V10A10 10 0 0 0 110 0Z', { fill: 'accent', line: 'none', text: 'on', keep: [10, 10, 10, 10], inset: 6, label: 'Hello!' }),
  made('Keyboard', 'keys,typing,input', [WIDE, 92], [...keys, ...special], { draw: '+B0 0 180 92', fill: 'pale', line: 'none' }),
  made('Page dots', 'pages,position,slides', [48, 8], [solid('O4 4 3', { fill: 'accent' }), solid(['O14 4 3', 'O24 4 3', 'O34 4 3', 'O44 4 3'], { fill: 'gray' })], { draw: '+B0 0 48 8', fill: 'none', line: 'none', square: true }),
  fingertip('Tap', 'press,click', [36, 36], '-O18 18 14', 18, 18), fingertip('Swipe left', 'slide,wipe', [60, 24], '-M36 12H8M14 6L8 12L14 18', 48, 12), fingertip('Swipe right', 'slide,wipe', [60, 24], '-M24 12H52M46 6L52 12L46 18', 12, 12), fingertip('Swipe up', 'scroll,slide', [24, 60], '-M12 36V8M6 14L12 8L18 14', 12, 48), fingertip('Swipe down', 'scroll,slide', [24, 60], '-M12 24V52M6 46L12 52L18 46', 12, 12),
  icon('Pinch', `${W},gesture,fingers,touch,zoom`, [60, 60], [{ fill: 'accent', line: 'none', draw: ['O16 44 9', 'O44 16 9'], cells: { FillForegndTrans: 0.45 } }, lines('-M6 54L1 59M1 53V59H7M54 6L59 1M53 1H59V7', { line: 'accent', weight: 1.75 })], { size: 9, points: '' }),
]);

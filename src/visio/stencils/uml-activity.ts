// Activities and states of UML: what happens one after another, and what something can be.
import { connector, group, icon, lines, shape, solid, span, stencil, type Extras, type Part } from './build.ts';
import { container, PLAIN } from './frame.ts';

const A = 'uml,activity', S = 'uml,state', BOX: Extras = { size: 10, round: 10 }, ROUND = [24, 24] as const;
const dot = (r: number): Part => solid(`O12 12 ${r}`);

export default stencil('uml-activity', [
  icon('Start', `${A},${S},initial,begin,dot`, ROUND, '+O12 12 10', { fill: 'open', line: 'none' }),
  icon('End', `${A},${S},final,stop,bull's eye`, ROUND, [{ fill: 'paper', draw: 'O12 12 11' }, dot(6.5)]),
  icon('Flow final', `${A},flow final,cross`, ROUND, ['O12 12 11', '-M4.200 4.200L19.800 19.800M19.800 4.200L4.200 19.800'], { fill: 'paper' }),
  shape('Action', `${A},step,task`, [108, 42], 'B0 0 108 42', { ...BOX, label: 'Action' }),
  group('Call activity', `${A},behavior,rake,subactivity`, [108, 42], [lines('-M92 28V34M85 34V31H99V34M92 31V34', { pin: 'br' })], { draw: 'B0 0 108 42', ...BOX, label: 'Activity' }),
  shape('Decision', `${A},merge,branch,choice,if`, [42, 42], 'M21 0L42 21L21 42L0 21Z', { square: true, at: 'below', size: 9 }),
  shape('Fork or join', `${A},parallel,synchronize,bar,horizontal`, [108, 5], '+B0 0 108 5', { fill: 'open', line: 'none', points: '18 0,54 0,90 0,18 5,54 5,90 5', at: 'below' }),
  shape('Upright fork or join', `${A},parallel,synchronize,bar,vertical`, [5, 108], '+B0 0 5 108', { fill: 'open', line: 'none', points: '0 18,0 54,0 90,5 18,5 54,5 90', at: 'below' }),
  shape('Object', `${A},data,node,box`, [96, 36], 'B0 0 96 36', { size: 10, label: 'Object' }),
  shape('Data store', `${A},storage,database`, [96, 42], 'B0 0 96 42', { size: 10, label: '«datastore»\nData' }),
  shape('Send signal', `${A},emit,event,message`, [108, 42], 'M0 0H92L108 21L92 42H0Z', { keep: [0, 0, 16, 0], at: [0, 0, 98, 42], size: 10, label: 'Send' }),
  shape('Receive signal', `${A},accept event,wait,message`, [108, 42], 'M0 0H108V42H0L16 21Z', { keep: [16, 0, 0, 0], at: [12, 0, 96, 42], size: 10, label: 'Receive', points: '54 0,108 21,54 42,16 21' }),
  icon('Wait for a time', `${A},accept time event,hourglass,timer`, [28, 40], 'M0 0H28L0 40H28Z', { size: 9 }),
  shape('Pin', `${A},input,output,parameter`, [12, 12], 'B0 0 12 12', { square: true, at: 'below', size: 8 }),
  container('Region', `${A},interruptible,expansion`, [180, 108], { dash: 2, round: 12, high: 20, head: { ...PLAIN, align: 'center' }, label: 'Region' }),
  connector('Flow', `${A},${S},transition,control,arrow`, { end: 12, size: 9 }),
  connector('Object flow', `${A},data,arrow`, { end: 12, dash: 2, size: 9 }),
  span('Interrupting edge', `${A},lightning,exception,zigzag,arrow`, [96, 12], '-M0 1H56L42 11H96', { fill: 'none', end: 12, margin: [0, 6, 0, 6], keep: [42, 0, 40, 0] }),

  shape('State', `${S},condition,status`, [96, 40], 'B0 0 96 40', { ...BOX, label: 'State' }),
  group('State with activities', `${S},entry,exit,do`, [132, 72], [lines('-M0 22H132'), { fill: 'none', line: 'none', box: [0, 22, 132, 50], label: 'entry / action\ndo / activity\nexit / action', align: 'left', anchor: 'top', size: 9 }], { draw: 'B0 0 132 72', ...BOX, keep: [0, 22, 0, 0], at: [0, 0, 132, 22], bold: true, label: 'State' }),
  container('Composite state', `${S},composite,nested`, [192, 120], { draw: '-B0 0 192 120 10', keep: [10, 22, 10, 10], head: { draw: 'M10 0H182A10 10 0 0 1 192 10V22H0V10A10 10 0 0 1 10 0Z', keep: [10, 10, 10, 0] }, label: 'State' }),
  shape('Submachine state', `${S},submachine,reference`, [108, 48], ['B0 0 108 48', '-O82 39 4M94 39A4 4 0 1 1 94 38.990M86 39H90'], { ...BOX, keep: [0, 0, 28, 14], at: [0, 0, 108, 36], label: 'State: machine' }),
  shape('History', `${S},shallow,remember,h`, ROUND, 'O12 12 11', { square: true, inset: 0, size: 10, label: 'H' }),
  shape('Deep history', `${S},remember,h`, ROUND, 'O12 12 11', { square: true, inset: 0, size: 10, label: 'H*' }),
  shape('Choice', `${S},decision,branch`, ROUND, 'M12 0L24 12L12 24L0 12Z', { square: true, at: 'below', size: 9 }),
  icon('Junction', `${S},dot,merge`, [14, 14], '+O7 7 6', { fill: 'open', line: 'none' }),
  icon('Entry', `${S},entry point,circle`, [18, 18], 'O9 9 8', { fill: 'paper', size: 9 }),
  icon('Exit', `${S},exit point,circle,cross`, [18, 18], ['O9 9 8', '-M3.300 3.300L14.700 14.700M14.700 3.300L3.300 14.700'], { fill: 'paper', size: 9 }),
  icon('Terminate', `${S},destroy,cross`, [18, 18], '-M1 1L17 17M17 1L1 17', { fill: 'none', weight: 1.5, points: '9 9' }),
]);

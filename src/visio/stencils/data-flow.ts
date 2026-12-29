// Where data comes from, what is done with it and where it stays, in the two usual ways of drawing that.
import { connector, group, lines, shape, stencil, type Extras } from './build.ts';
import { container, PLAIN } from './frame.ts';

const D = 'data flow,dfd', Y = `${D},yourdon,demarco,coad`, G = `${D},gane sarson,ssadm`, TEXT: Extras = { size: 10 };

export default stencil('data-flow', [
  shape('Process', `${Y},circle,bubble,function`, [78, 78], 'O39 39 39', { ...TEXT, at: [11, 14, 56, 50], label: 'Process' }),
  group('Numbered process', `${Y},circle,bubble,function`, [84, 84], [lines('-M8 24H76'), { fill: 'none', line: 'none', box: [20, 5, 44, 19], label: '1.0', bold: true, size: 10, inset: 1 }], { ...TEXT, draw: 'O42 42 42', at: [10, 26, 64, 46], label: 'Process' }),
  shape('Multiple process', `${Y},double circle,multiple`, [84, 84], ['O42 42 42', '-O42 42 37'], { ...TEXT, at: [14, 18, 56, 48], label: 'Process' }),
  shape('External entity', `${Y},outside,terminator,source,sink`, [96, 54], 'B0 0 96 54', { ...TEXT, label: 'Entity' }),
  shape('Data store', `${Y},file,parallel lines`, [96, 36], ['+B0 0 96 36', '-M0 0H96M0 36H96'], { ...TEXT, label: 'Data' }),
  shape('Round data store', `${Y},curved,c shape`, [96, 40], ['+M10 0H96V40H10C-3 32 -3 8 10 0Z', '-M96 0H10C-3 8 -3 32 10 40H96'], { ...TEXT, keep: [10, 0, 0, 0], label: 'Data', points: '48 0,96 20,48 40,0 20' }),
  connector('Curved data flow', `${Y},data,arrow`, { end: 4, size: 9 }, 'curved'),
  connector('Control flow', `${Y},signal,dashed,arrow`, { end: 4, dash: 2, size: 9 }, 'curved'),

  group('Process, Gane-Sarson', `${G},number,rounded,function`, [108, 72], [lines('-M0 20H108'), { fill: 'none', line: 'none', box: [0, 0, 108, 20], label: '1.0', bold: true, size: 10, inset: 1 }], { ...TEXT, draw: 'B0 0 108 72', round: 8, keep: [0, 20, 0, 0], at: [0, 20, 108, 52], label: 'Process' }),
  shape('External entity, Gane-Sarson', `${G},outside,source,sink,shadow`, [102, 60], ['M0 0H96V6H102V60H6V54H0Z', '-M6 54V6H96', '-B6 6 96 54'], { ...TEXT, keep: [6, 6, 6, 6], at: [6, 6, 96, 54], label: 'Entity' }),
  group('Data store, Gane-Sarson', `${G},file,open ended`, [132, 36], [lines('-M28 0V36'), { fill: 'none', line: 'none', box: [0, 0, 28, 36], label: 'D1', bold: true, size: 10, inset: 1 }], { ...TEXT, draw: ['+B0 0 132 36', '-M132 0H0V36H132'], keep: [28, 0, 0, 0], at: [28, 0, 104, 36], label: 'Data' }),
  connector('Data flow', `${G},data,arrow`, { end: 4, size: 9 }),
  connector('Two-way data flow', `${D},data,double arrow`, { begin: 4, end: 4, size: 9 }),
  connector('Material flow', `${G},material,goods,thick arrow`, { end: 4, weight: 3, endSize: 1, size: 9 }),
  container('System boundary', `${D},trust,system,context`, [216, 144], { dash: 2, round: 8, high: 20, head: PLAIN, label: 'System' }),
]);

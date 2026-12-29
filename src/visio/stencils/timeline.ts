// What happens when: lines of time with what stands on them, and the bars of a Gantt chart.
import { DATE, group, shape, solid, span, stencil, type Extras, type Paint, type Shape } from './build.ts';
import { list } from './frame.ts';

const T = 'timeline,time,schedule', G = 'gantt,project,schedule', DATED = { Date: DATE } as const, PERIOD = { Start: DATE, End: DATE } as const;
const bar = (name: string, words: string, more: Extras, draw: string | readonly string[] = 'B0 0 324 22'): Shape => span(name, `${T},axis,${words}`, [324, 22], draw, { fill: 'soft', data: PERIOD, size: 9, ...more });
const ticks = (count: number, from: number, to: number): string => Array.from({ length: count - 1 }, (_, i) => `M${324 * (i + 1) / count} ${from}V${to}`).join('');
const milestone = (name: string, words: string, draw: string, color: Paint = 'accent', more: Extras = {}): Shape => shape(name, `${T},milestone,event,date,${words}`, [18, 18], draw, { fill: color, line: 'none', square: true, size: 9, at: [-27, -28, 72, 26], anchor: 'bottom', inset: 1, label: 'Milestone', data: DATED, points: '9 18', margin: [28, 28, 28, 0], cells: { ObjType: 1 }, ...more });
const PERCENT = 'MIN(1,MAX(0,Sheet.1!Prop.Complete/100))';
const task = (name: string, words: string, color: Paint): Shape => group(name, `${G},task,bar,progress,${words}`, [144, 18], [solid('B0 0 144 18', { fill: 'text', cells: { FillForegndTrans: 0.72, Width: `=Sheet.1!Width*${PERCENT}`, PinX: '=Width*0.5', LocPinX: '=Width*0.5' } })], {
  draw: '+B0 0 144 18', fill: color, line: 'none', text: 'dark', size: 9, align: 'left', at: [148, 0, 108, 18], label: 'Task', data: { Name: 'Task', Start: DATE, End: DATE, Complete: 40, Owner: '' }, points: '0 9,144 9', margin: [0, 0, 60, 0],
});

export default stencil('timeline', [
  bar('Block timeline', 'bar,thick', {}),
  bar('Timeline with ticks', 'line,ruler', { fill: 'none', points: '' }, ['-M0 11H324', `-M0 3V19${ticks(6, 6, 16)}M324 3V19`]),
  bar('Timeline arrow', 'bar,direction', { keep: [0, 0, 16, 0] }, 'M0 0H308L324 11L308 22H0Z'),
  bar('Round timeline', 'bar,capsule', { cells: { Rounding: '=Height*0.5' } }),
  bar('Thin timeline', 'line,arrow', { fill: 'none', weight: 3, end: 4, endSize: 1, points: '' }, '-M0 11H324'),
  ...([['Months', 'year', ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']], ['Quarters', 'year', ['Q1', 'Q2', 'Q3', 'Q4']], ['Week', 'days', ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']]] as const).map(([name, words, all]) =>
    group(name, `${T},scale,header,calendar,${words}`, [324, 20], all.map((label, i) => ({ box: [324 * i / all.length, 0, 324 / all.length, 20] as const, fill: 'soft' as const, draw: `B0 0 ${324 / all.length} 20`, label, size: 9, inset: 0 })), { points: '' })),
  milestone('Diamond milestone', 'rhombus', '+M9 0L18 9L9 18L0 9Z'),
  milestone('Round milestone', 'circle,dot', '+O9 9 8'),
  milestone('Triangle milestone', 'arrow,down', '+M0 2H18L9 18Z'),
  milestone('Star milestone', 'important', '+M9 0L11.800 6.200L18 6.900L13.300 11.300L14.600 18L9 14.600L3.400 18L4.700 11.300L0 6.900L6.200 6.200Z', 'amber'),
  milestone('Pin milestone', 'marker,place', '+M9 18L3.500 10.500A6.700 6.700 0 1 1 14.500 10.500Z', 'red'),
  shape('Line milestone', `${T},milestone,event,date,stem`, [90, 48], '-M45 28V48', { fill: 'none', end: 10, at: [0, 0, 90, 28], anchor: 'bottom', size: 9, inset: 2, label: '#Milestone\nDate', data: DATED, points: '45 48' }),
  shape('Milestone card', `${T},event,date,callout,box`, [96, 56], 'M0 0H96V42H54L48 56L42 42H0Z', { keep: [47, 0, 47, 14], at: [0, 0, 96, 42], size: 9, label: '#Milestone\nDate', data: DATED, points: '48 56' }),
  span('Interval', `${T},phase,period,block`, [108, 22], '+B0 0 108 22', { fill: 'accent', line: 'none', text: 'on', size: 9, label: 'Phase', data: PERIOD }),
  span('Bracket interval', `${T},phase,period,brace`, [108, 10], '-M0 10V0H108V10', { fill: 'none', size: 9, at: [0, -17, 108, 16], anchor: 'bottom', inset: 1, label: 'Phase', data: PERIOD, margin: [0, 18, 0, 0] }),
  span('Arrow interval', `${T},phase,period,duration`, [108, 0], '-M0 0H108', { fill: 'none', begin: 4, end: 4, size: 9, at: [0, -17, 108, 16], anchor: 'bottom', inset: 1, label: 'Phase', data: PERIOD, margin: [0, 18, 0, 6] }),
  shape('Today', `${T},now,marker,line`, [36, 108], ['+B0 0 36 15 3', '-M18 15V108'], { fill: 'red', line: 'red', weight: 1.5, text: 'on', keep: [0, 16, 0, 0], at: [0, 0, 36, 15], size: 8, bold: true, inset: 0, label: 'Today', data: DATED, points: '' }),

  list('Gantt chart', `${G},frame,rows`, [432, 216], 2, { high: 20, head: { fill: 'soft' }, label: 'Project', points: '', about: { msvSDListSpacing: 0.0833, msvSDContainerMargin: 0.125 } }),
  task('Task bar', 'blue', 'blue'),
  task('Finished task', 'done,green', 'green'),
  task('Late task', 'critical,behind,red', 'red'),
  span('Summary bar', `${G},phase,group of tasks`, [180, 14], '+M0 0H180V14L172 7H8L0 14Z', { fill: 'open', line: 'none', keep: [8, 0, 8, 0], size: 9, bold: true, at: [184, -3, 108, 16], align: 'left', label: 'Phase', data: PERIOD, margin: [0, 2, 60, 2] }),
  span('Slack', `${G},float,reserve,wait`, [72, 18], '+B0 6 72 6', { fill: 'gray', line: 'none', points: '', cells: { FillForegndTrans: 0.5 } }),
  shape('Gantt milestone', `${G},diamond,date`, [16, 16], '+M8 0L16 8L8 16L0 8Z', { fill: 'open', line: 'none', square: true, size: 9, at: [20, -1, 90, 18], align: 'left', label: 'Milestone', data: DATED, points: '0 8,16 8', margin: [0, 0, 80, 0] }),
  shape('Task row', `${G},grid,line,name`, [396, 24], '-M0 24H396M108 0V24', { fill: 'none', keep: [108, 0, 0, 0], at: [0, 0, 108, 24], align: 'left', size: 9, label: 'Task', points: '', line: 'gray', weight: 0.5 }),
  shape('Legend', `${T},${G},key,explanation`, [108, 60], 'B0 0 108 60', { fill: 'paper', align: 'left', anchor: 'top', size: 9, inset: 6, label: '#Legend', points: '' }),
  shape('Time grid', `${G},columns,days,lines`, [324, 144], `-B0 0 324 144${ticks(12, 0, 144)}`, { fill: 'none', line: 'gray', weight: 0.5, points: '' }),
]);

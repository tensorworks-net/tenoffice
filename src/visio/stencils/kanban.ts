// A board of cards that go from column to column as the work is done.
import { group, shape, solid, stencil, type Extras, type Paint, type Shape } from './build.ts';
import { container, list, PLAIN } from './frame.ts';

const K = 'kanban,board,agile,scrum', DATA = { Title: 'Title', Owner: '', Estimate: 0, Due: '', Priority: ['normal', 'high;normal;low'] } as const;
const card = (name: string, words: string, color: Paint, more: Extras = {}): Shape => group(name, `${K},card,ticket,story,task,${words}`, [126, 60], [solid('B0 0 5 60', { fill: color, keep: [5, 0, 0, 0] })], {
  draw: 'B0 0 126 60', fill: 'paper', keep: [5, 0, 0, 0], at: [6, 0, 120, 60], align: 'left', anchor: 'top', size: 9, inset: 5, label: '#{=Prop.Title}\nWhat is to be done', data: DATA, ...more,
});
const chip = (name: string, words: string, color: Paint, text: Paint, label: string): Shape => shape(name, `${K},tag,label,${words}`, [48, 16], '+B0 0 48 16', { fill: color, line: 'none', text, size: 8, bold: true, inset: 1, label, points: '', cells: { Rounding: '=Height*0.5' } });

export default stencil('kanban', [
  list('Board', `${K},columns`, [450, 324], 0, { high: 24, head: { fill: 'soft' }, label: 'Board', points: '', about: { msvSDContainerMargin: 0.0833, msvSDListSpacing: 0.0833 } }),
  list('Column', `${K},stage,to do,doing,done,list`, [144, 288], 2, { high: 24, label: 'To do', points: '', draw: 'B0 0 144 288', fill: 'fill', head: { ...PLAIN, align: 'center' }, cells: { FillForegndTrans: 0.35 }, about: { msvSDContainerMargin: 0.125, msvSDListSpacing: 0.0833, msvSDContainerExcludedCategories: '' } }),
  list('Column with a limit', `${K},stage,wip limit,doing,list`, [144, 288], 2, {
    high: 24, label: 'Doing', points: '', draw: 'B0 0 144 288', fill: 'fill', keep: [0, 24, 40, 0], head: PLAIN, data: { Limit: 3 }, cells: { FillForegndTrans: 0.35 }, about: { msvSDContainerMargin: 0.125, msvSDListSpacing: 0.0833, msvSDContainerExcludedCategories: '' },
    more: [{ box: [114, 4, 24, 16], fill: 'soft', line: 'none', draw: '+B0 0 24 16 8', label: '#{=Sheet.1!Prop.Limit|0}', size: 9, inset: 0 }],
  }),
  container('Row across the board', `${K},swimlane,epic,class of service`, [450, 108], { side: 'left', high: 24, label: 'Team', points: '' }),
  card('Card', 'blue', 'blue'),
  card('Green card', 'feature', 'green'),
  card('Amber card', 'improvement', 'amber'),
  card('Red card', 'bug,urgent,defect', 'red'),
  card('Violet card', 'research,spike', 'violet'),
  card('Gray card', 'chore,maintenance', 'gray'),
  group('Card with an owner', `${K},ticket,story,person,initials,estimate`, [126, 72], [
    { box: [7, 50, 16, 16], pin: 'bl', fill: 'blue', line: 'none', text: 'on', draw: '+O8 8 8', label: '#AB', size: 7, inset: 0 }, { box: [98, 50, 22, 15], pin: 'br', fill: 'soft', line: 'none', draw: '+B0 0 22 15 7', label: '{=Sheet.1!Prop.Estimate|0}', size: 8, inset: 0 },
  ], { draw: 'B0 0 126 72', fill: 'paper', keep: [0, 0, 0, 24], at: [0, 0, 126, 50], align: 'left', anchor: 'top', size: 9, inset: 6, label: '#{=Prop.Title}\nWhat is to be done', data: { ...DATA, Estimate: 3 } }),
  chip('Feature', 'new', 'blue', 'on', 'Feature'),
  chip('Bug', 'defect,error', 'red', 'on', 'Bug'),
  chip('Done', 'finished', 'green', 'on', 'Done'),
  chip('Waiting', 'pending', 'amber', '#1F2D42', 'Waiting'),
  group('Blocked', `${K},stuck,stop,impediment`, [18, 18], [{ fill: 'none', line: 'white', weight: 2.25, draw: '-M5 9H13' }], { draw: '+O9 9 9', fill: 'red', line: 'none', square: true, at: 'below', size: 9, points: '' }),
  shape('Person', `${K},avatar,owner,initials`, [24, 24], '+O12 12 12', { fill: 'blue', line: 'none', text: 'on', square: true, size: 9, bold: true, inset: 0, label: 'AB', points: '' }),
]);

// Thoughts as they come: topics with branches, notes to stick on a board, and marks for them.
import { connector, group, icon, PILL, shape, solid, stencil, type Extras, type Shape } from './build.ts';
import { container, PLAIN } from './frame.ts';

const note = (name: string, words: string, color: `#${string}`): Shape =>
  group(name, `sticky note,post-it,brainstorming,${words}`, [84, 84], [{ fill: '=MSOSHADE(Sheet.1!FillForegnd,14)', line: 'none', draw: 'M68 84V68H84Z', pin: 'br' }], { draw: '+M0 0H84V68L68 84H0Z', keep: [0, 0, 16, 16], fill: color, line: 'none', text: '#2B2B2B', size: 11, points: '42 0,84 42,42 84,0 42' });
const badge = (name: string, words: string, color: 'red' | 'amber' | 'green' | 'blue' | 'gray', label: string): Shape => shape(name, `marker,brainstorming,${words}`, [20, 20], '+O10 10 10', { square: true, fill: color, line: 'none', text: 'on', bold: true, size: 11, inset: 0, label, points: '' });
const topic: Extras = { label: 'Topic' };

export default stencil('mind-map', [
  shape('Central idea', 'main topic,mind map,center,brainstorming', [132, 60], 'O66 30 66 30', { fill: 'accent', line: 'none', text: 'on', bold: true, size: 13, label: 'Central idea', at: [14, 6, 104, 48] }),
  shape('Main topic', 'branch,mind map,brainstorming', [108, 36], 'B0 0 108 36', { ...PILL, ...topic }),
  shape('Topic', 'branch,mind map,brainstorming', [96, 30], 'B0 0 96 30', { round: 6, ...topic, size: 11 }),
  shape('Subtopic', 'branch,underlined,mind map,brainstorming', [84, 22], '-M0 22H84', { fill: 'none', ...topic, size: 11, anchor: 'bottom', points: '0 22,84 22', inset: 2 }),
  shape('Floating topic', 'loose,mind map,brainstorming', [96, 30], 'B0 0 96 30', { round: 6, dash: 2, fill: 'paper', ...topic, size: 11 }),
  shape('Cloud topic', 'idea,thought,mind map,brainstorming', [120, 66], 'M30 62A19 19 0 0 1 13 31A18 18 0 0 1 35 12A24 24 0 0 1 77 9A19 19 0 0 1 104 24A17.500 17.500 0 0 1 106 55A20 20 0 0 1 82 62A36 36 0 0 1 56 62A34 34 0 0 1 30 62Z', { ...topic, at: [18, 14, 84, 42], points: '56 2,117 40,56 65,8 45' }),
  connector('Branch', 'curved line,thick,mind map', { weight: 2.25 }, 'curved'),
  connector('Thin branch', 'curved line,mind map', {}, 'curved'),
  connector('Relationship', 'dashed,arrow,association,mind map', { dash: 2, end: 12 }, 'curved'),
  container('Boundary', 'around topics,mind map', [168, 96], { draw: 'B0 0 168 96', fill: 'area', dash: 2, round: 12, high: 20, cells: { FillForegndTrans: 0.5 }, head: PLAIN, label: 'Boundary' }),
  shape('Summary', 'brace,sum up,mind map', [16, 84], '-M0 0Q8 0 8 8V34Q8 42 16 42Q8 42 8 50V76Q8 84 0 84', { fill: 'none', keep: [0, 9, 0, 9], points: '16 42', at: 'below' }),
  note('Yellow note', 'idea', '#FCE98B'),
  note('Orange note', 'problem', '#FBCB9A'),
  note('Pink note', 'risk', '#F7BFD0'),
  note('Blue note', 'fact', '#BCDDF6'),
  note('Green note', 'action', '#C5E8BE'),
  note('Violet note', 'question', '#D8CBF2'),
  icon('Idea', 'light bulb,insight,brainstorming', [40, 56], [{ fill: '#FCE98B', draw: 'M12 40C12 32 2 28 2 17A18 17 0 0 1 38 17C38 28 28 32 28 40Z' }, { fill: 'none', draw: '-M13 46H27M16 52H24M15 20L20 25L25 20M20 25V40' }], { points: '' }),
  badge('Priority 1', 'number,first', 'red', '1'),
  badge('Priority 2', 'number,second', 'amber', '2'),
  badge('Priority 3', 'number,third', 'green', '3'),
  badge('Question', 'unknown,ask', 'blue', '?'),
  badge('Important', 'exclamation,attention', 'red', '!'),
  icon('Vote', 'dot,voting,sticker,brainstorming', [16, 16], '+O8 8 8', { fill: 'red', line: 'none', points: '' }),
  icon('Done', 'check,agreed,brainstorming', [20, 20], [{ fill: 'green', line: 'none', draw: 'O10 10 10' }, { fill: 'none', line: 'white', weight: 2, draw: '-M5.500 10.500L8.800 13.800L14.800 7' }], { points: '' }),
  icon('Flag', 'follow up,marker,brainstorming', [24, 32], [{ fill: 'red', line: 'none', draw: 'M4 2C10 -1 14 5 22 2V16C14 19 10 13 4 16Z' }, solid('B2 0 2 32 1')], { points: '' }),
]);

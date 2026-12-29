// People and who they report to. What a box says is its data, so that a table of people can fill it in.
import { connector, group, shape, stencil, type Extras, type Part, type Size } from './build.ts';
import { container, PLAIN } from './frame.ts';

const SIZE: Size = [126, 54];
const data = (title: string, name = 'Name') => ({ Name: name, Title: title, Department: '', Email: '', Telephone: '', Cost: 0, Owner: '' });
const person = (title: string, more: Extras = {}): Extras => ({ data: data(title), label: '#{=Prop.Name}\n{=Prop.Title}', size: 10, ...more });
// A head and shoulders, for where the picture of somebody goes.
const face = (x: number, y: number, box: number): readonly Part[] => { const s = box / 40, at = (n: number) => +(n * s).toFixed(2); return [{ box: [x, y, box, box], pin: 'l', fill: 'soft', line: 'none', draw: `B0 0 ${box} ${box}` }, { box: [x, y, box, box], pin: 'l', fill: 'line', line: 'none', draw: `O${at(20)} ${at(15)} ${at(7.5)}M${at(5)} ${at(40)}V${at(38)}A${at(15)} ${at(12)} 0 0 1 ${at(35)} ${at(38)}V${at(40)}Z` }]; };

export default stencil('org-chart', [
  shape('Executive', 'head,chief,ceo,president,org chart,person', [144, 60], ['B0 0 144 60', '-M0 4H144'], person('Chief executive', { fill: 'soft', weight: 1.5, keep: [0, 5, 0, 0] })),
  group('Manager', 'boss,lead,org chart,person', SIZE, [{ fill: 'line', line: 'none', draw: 'B0 0 126 5' }], { draw: 'B0 0 126 54', keep: [0, 5, 0, 0], at: [0, 5, 126, 49], ...person('Manager') }),
  shape('Position', 'employee,member,staff,org chart,person', SIZE, 'B0 0 126 54', person('Position')),
  shape('Assistant', 'secretary,support,org chart,person', SIZE, 'B0 0 126 54', person('Assistant', { round: 8 })),
  shape('Consultant', 'external,contractor,advisor,org chart,person', SIZE, 'B0 0 126 54', person('Consultant', { fill: 'paper', cells: { ShdwPattern: 0 } })),
  shape('Vacancy', 'open position,hiring,empty,org chart', SIZE, 'B0 0 126 54', person('Vacancy', { fill: 'paper', dash: 2, data: data('Position', 'Open'), italic: true })),
  shape('Multiple positions', 'staff,group,several,org chart', [126, 58], ['M4 0H126V54H122V58H0V4H4Z', '-M4 4H122V54'], person('Positions', { at: [0, 4, 122, 54], keep: [4, 4, 4, 4], data: { ...data('Staff', 'Several'), Count: 3 }, points: '63 0,126 29,63 58,0 29' })),
  group('Person with a picture', 'employee,photo,portrait,org chart', [144, 54], face(7, 7, 40), { draw: 'B0 0 144 54', keep: [50, 0, 0, 0], at: [50, 0, 94, 54], align: 'left', ...person('Position') }),
  group('Person with a picture on top', 'employee,photo,portrait,org chart', [96, 96], face(28, 8, 40).map((part) => ({ ...part, pin: 't' as const })), { draw: 'B0 0 96 96', keep: [0, 50, 0, 0], at: [0, 50, 96, 44], ...person('Position') }),
  group('Person in detail', 'employee,contact,email,telephone,department,org chart', [168, 72], [...face(8, 16, 40), { fill: 'line', line: 'none', draw: 'B0 0 168 4' }], { draw: 'B0 0 168 72', keep: [54, 4, 0, 0], at: [54, 4, 114, 68], align: 'left', size: 9, data: { ...data('Position'), Department: 'Department', Email: 'name@example.com' }, label: '#{=Prop.Name}\n{=Prop.Title}\n{=Prop.Department}\n{=Prop.Email}' }),
  shape('Department', 'division,unit,org chart', [126, 40], 'B0 0 126 40', { fill: 'soft', bold: true, label: 'Department', data: { Manager: '', Cost: 0, Owner: '' }, size: 10 }),
  container('Team', 'org chart', [180, 108], { dash: 2, round: 6, high: 20, head: PLAIN, label: 'Team' }),
  shape('Chart title', 'name,date,heading,org chart', [216, 40], '+B0 0 216 40', { fill: 'none', line: 'none', label: '#Company', size: 16, points: '' }),
  connector('Reports to', 'line,solid,superior,org chart'),
  connector('Dotted-line report', 'also reports to,matrix,org chart', { dash: 2 }),
]);

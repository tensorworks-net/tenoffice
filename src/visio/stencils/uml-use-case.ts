// Use cases of UML: who wants what of a system.
import { connector, group, icon, lines, shape, stencil, type Draw } from './build.ts';
import { container, PLAIN } from './frame.ts';

const FIGURE: Draw = ['O18 9 8', '-M18 17V40M2 24H34M18 40L4 60M18 40L32 60'], UML = 'uml,use case';

export default stencil('uml-use-case', [
  icon('Actor', `${UML},person,user,role,stick figure`, [36, 60], FIGURE, { label: 'Actor', size: 10, points: '18 0,36 24,18 60,0 24', margin: [8, 0, 8, 18] }),
  shape('Use case', `${UML},goal,function,ellipse`, [120, 54], 'O60 27 60 27', { at: [14, 7, 92, 40], size: 10, label: 'Use case' }),
  group('Use case with extension points', `${UML},extends`, [144, 78], [lines('-M7 27H137'), { fill: 'none', line: 'none', box: [20, 29, 104, 40], label: '#extension points\nname', size: 9, anchor: 'top', inset: 2 }], { draw: 'O72 39 72 39', at: [20, 6, 104, 20], size: 10, label: 'Use case' }),
  container('System', `${UML},subject,boundary`, [192, 168], { head: { ...PLAIN, align: 'center' }, label: 'System' }),
  icon('Business actor', `${UML},person,organization,role`, [36, 60], [...FIGURE as readonly string[], '-M14.500 16.200L24.600 4.300'], { label: 'Business actor', size: 10, points: '18 0,36 24,18 60,0 24', margin: [18, 0, 18, 18] }),
  shape('Business use case', `${UML},goal`, [120, 54], ['O60 27 60 27', '-M88 50.800L112 13'], { at: [14, 7, 86, 40], size: 10, label: 'Use case' }),
  shape('Collaboration', `${UML},dashed ellipse,together`, [120, 54], 'O60 27 60 27', { dash: 2, at: [14, 7, 92, 40], size: 10, label: 'Collaboration' }),
  shape('System actor', `${UML},external system,box`, [84, 42], 'B0 0 84 42', { size: 10, label: '«actor»\nSystem' }),
  connector('Association', `${UML},takes part,communicates,line`, {}, 'straight'),
  connector('Include', `${UML},uses,dashed,dependency`, { dash: 2, end: 12, label: '«include»', size: 9 }, 'straight'),
  connector('Extend', `${UML},optional,dashed,dependency`, { dash: 2, end: 12, label: '«extend»', size: 9 }, 'straight'),
  connector('Generalization', `${UML},inheritance,is a,triangle`, { end: 16, endSize: 3 }, 'straight'),
]);

// Components and deployment of UML: the pieces that a system is made of, and the machines that they run on.
import { connector, group, lines, shape, stencil, type Extras, type Part, type Shape } from './build.ts';
import { container, PLAIN, type Frame } from './frame.ts';

const UML = 'uml,component,deployment', TITLE: Extras = { size: 10, bold: true };
const mark: Part = { box: [100, 6, 16, 14], pin: 'tr', draw: ['B3 0 13 14', 'B0 2.500 6 3', 'B0 8.500 6 3'], fill: 'paper' };
const D = 12, CUBE: Frame = { draw: [`M0 ${D}L${D} 0H144V${84 - D}L${144 - D} 84H0Z`, `-M0 ${D}H${144 - D}V84M${144 - D} ${D}L144 0`], fill: 'fill', keep: [D, D + 32, D, D], high: D + 32, points: '78 0,144 36,66 84,0 48' };
const node = (name: string, words: string, label: string): Shape => container(name, `${UML},cube,${words}`, [144, 84], { ...CUBE, label, head: { ...PLAIN, text: 'text', align: 'center', box: [0, D, 144 - D, 32], inset: 2 } });

export default stencil('uml-component', [
  group('Component', `${UML},module,part`, [120, 54], [{ ...mark, draw: ['B3 0 13 14'] }, { ...mark, draw: ['B0 2.500 6 3', 'B0 8.500 6 3'] }], { draw: 'B0 0 120 54', ...TITLE, label: 'Component', at: [0, 12, 120, 42] }),
  shape('Component, old style', `${UML},module,uml 1`, [120, 54], ['M10 0H120V54H10V44H20V34H10V20H20V10H10Z', 'M0 10H10V20H0ZM0 34H10V44H0Z', '-M10 10V20M10 34V44'], { keep: [20, 10, 0, 10], at: [20, 0, 100, 54], ...TITLE, label: 'Component' }),
  container('Subsystem', `${UML},component`, [180, 120], { high: 24, label: '«subsystem» Name', head: PLAIN, more: [{ ...mark, box: [160, 5, 16, 14], draw: ['B3 0 13 14'] }, { ...mark, box: [160, 5, 16, 14], draw: ['B0 2.500 6 3', 'B0 8.500 6 3'] }] }),
  shape('Port', `${UML},connection,gate,square`, [12, 12], 'B0 0 12 12', { square: true, at: 'below', size: 8, fill: 'paper' }),
  shape('Provided interface', `${UML},lollipop,ball,offers`, [48, 16], ['-M0 8H33', 'O40 8 7'], { keep: [0, 0, 16, 0], points: '0 8,47 8', at: 'below', size: 9 }),
  shape('Required interface', `${UML},socket,half circle,needs`, [48, 18], ['-M0 9H31', '-M40 0A9 9 0 0 0 40 18'], { fill: 'none', keep: [0, 0, 17, 0], points: '0 9,31 9', at: 'below', size: 9 }),
  shape('Assembly', `${UML},ball and socket,connects,interface`, [84, 20], ['-M0 10H35M52 10H84', 'O45 10 7', '-M45 0A10 10 0 0 0 45 20'], { keep: [41, 0, 41, 0], points: '0 10,84 10', at: 'below', size: 9 }),
  node('Node', 'server,machine', 'Node'),
  node('Device', 'hardware,machine', '«device»\nServer'),
  node('Execution environment', 'runtime,platform', '«executionEnvironment»\nRuntime'),
  shape('Artifact', `${UML},file,executable,archive`, [120, 54], ['B0 0 120 54', '-M104 6H111L115 10V20H104ZM111 6V10H115'], { keep: [0, 22, 18, 0], at: [0, 8, 120, 46], size: 10, label: '«artifact»\nName' }),
  group('Database', `${UML},storage,data`, [84, 72], [lines('-M0 10A42 10 0 0 0 84 10')], { draw: 'M0 10A42 10 0 0 1 84 10V62A42 10 0 0 1 0 62Z', keep: [0, 20, 0, 10], at: [0, 20, 84, 42], size: 10, label: '«database»\nName' }),
  shape('Deployment specification', `${UML},settings,configuration`, [132, 54], 'B0 0 132 54', { size: 10, label: '«deployment spec»\nName' }),
  connector('Dependency', `${UML},uses,dashed arrow`, { dash: 2, end: 12, size: 9 }),
  connector('Deployed on', `${UML},deploy,dashed arrow`, { dash: 2, end: 12, size: 9, label: '«deploy»' }),
  connector('Communication path', `${UML},network,line,connects`, { size: 9 }),
]);

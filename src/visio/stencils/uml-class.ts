// Class diagrams of UML: what there is in a program, and how it hangs together.
import { connector, group, shape, stencil, type Extras, type Part, type Shape } from './build.ts';
import { container } from './frame.ts';

const HEAD = 26, WIDE = 138;
const listed = (label: string, more: Part = {}): Part => ({ label, align: 'left', anchor: 'top', size: 9, inset: 3, ...more });

// A box in compartments. The handle moves the line between the second and the third.
function classifier(name: string, words: string, heading: string, lists: readonly string[], more: Extras = {}): Shape {
  const head = heading.includes('\n') ? HEAD + 10 : HEAD, high = head + 28 * lists.length, rest = `Sheet.1!Height-${(head / 72).toFixed(4)}*Sheet.1!User.Fix`, line = 'Sheet.1!Controls.Divider.Y';
  const of: readonly Part[] = lists.map((label, i) => listed(label, {
    draw: `B0 0 ${WIDE} 28`, box: [0, head + 28 * i, WIDE, 28],
    ...(lists.length === 2 && { cells: i ? { Height: `=${line}`, PinY: `=${line}*0.5` } : { Height: `=${rest}-${line}`, PinY: `=(${rest}+${line})*0.5` } }),
  }));
  return group(name, `uml,${words}`, [WIDE, high], [{ box: [0, 0, WIDE, head], fill: 'soft', draw: `B0 0 ${WIDE} ${head}`, label: heading, size: 10, inset: 2 }, ...of], {
    keep: [0, head, 0, 0], ...(lists.length === 2 && { controls: { Divider: ['GUARD(Width*0.5)', 'Height*0.35', 'Where the operations begin'] } }), ...more,
  });
}
const line = (name: string, words: string, more: Extras): Shape => connector(name, `uml,relationship,line,${words}`, more);

// A filled diamond is none of the ends that a line can have. This one looks to where the line goes first.
const spot = (long: number, side: number): string => `{${long}*COS(User.Turn)+${side}*SIN(User.Turn)} {${long}*SIN(User.Turn)-${side}*COS(User.Turn)}`;
const DIAMOND = `M0 {0}L${spot(0.0833, 0.0417)}L${spot(0.1667, 0)}L${spot(0.0833, -0.0417)}Z`;

export default stencil('uml-class', [
  classifier('Class', 'object,type,attributes,operations', '#ClassName', ['+ attribute: Type', '+ operation(): Type']),
  shape('Simple class', 'uml,class,name only', [WIDE, 32], 'B0 0 138 32', { bold: true, size: 10, label: 'ClassName' }),
  classifier('Abstract class', 'base,class,abstract', '«abstract»\n#ClassName', ['- attribute: Type', '+ operation(): Type']),
  classifier('Interface', 'contract,protocol', '«interface»\n#InterfaceName', ['+ operation(): Type']),
  classifier('Enumeration', 'enum,values,literals', '«enumeration»\n#EnumName', ['FIRST\nSECOND']),
  classifier('Data type', 'struct,record,value', '«dataType»\n#TypeName', ['+ field: Type']),
  classifier('Signal', 'event,message', '«signal»\n#SignalName', ['+ value: Type']),
  classifier('Object', 'instance', 'object: ClassName', ['attribute = value']),
  group('Template class', 'uml,generic,parameter,class', [WIDE, 82], [{ box: [0, 10, WIDE, 26], fill: 'soft', draw: 'B0 0 138 26', label: '#ClassName', size: 10 }, listed('+ attribute: Type', { box: [0, 36, WIDE, 23], draw: 'B0 0 138 23' }), listed('+ operation(): Type', { box: [0, 59, WIDE, 23], draw: 'B0 0 138 23' }), { box: [98, 0, 48, 18], pin: 'tr', fill: 'paper', dash: 2, draw: 'B0 0 48 18', label: 'T', size: 9, inset: 0 }], { keep: [0, 36, 0, 0], margin: [0, 0, 8, 0] }),
  container('Package', 'uml,namespace,module,folder', [156, 96], { high: 20, draw: '-B0 20 156 76', keep: [66, 20, 0, 0], head: { box: [0, 0, 66, 20], fill: 'soft' }, label: 'Package', points: '78 20,156 57,78 96,0 57' }),
  shape('Note', 'uml,comment,remark', [120, 54], ['M0 0H108L120 12V54H0Z', '-M108 0V12H120'], { keep: [0, 12, 12, 0], align: 'left', size: 9, label: 'Note' }),
  shape('Constraint', 'uml,rule,condition', [96, 24], '+B0 0 96 24', { fill: 'none', line: 'none', label: '{constraint}', size: 9 }),
  line('Association', 'knows,uses', {}),
  line('Directed association', 'navigable,knows', { end: 12 }),
  line('Aggregation', 'has,shared,whole and part,diamond', { begin: 22 }),
  line('Composition', 'owns,whole and part,filled diamond', { draw: DIAMOND, cells: { FillForegnd: '=LineColor', FillPattern: 1 } }),
  line('Inheritance', 'generalization,extends,is a,subclass,triangle', { end: 16, endSize: 3 }),
  line('Realization', 'implements,interface,triangle', { end: 16, endSize: 3, dash: 2 }),
  line('Dependency', 'uses,needs', { end: 12, dash: 2 }),
  line('Note line', 'anchor,comment', { dash: 2 }),
  shape('Provided interface', 'uml,lollipop,ball', [40, 16], ['O8 8 7', '-M15 8H40'], { keep: [16, 0, 0, 0], points: '40 8,1 8', at: 'below', size: 9 }),
  shape('Association diamond', 'uml,n-ary,three way', [48, 30], 'M24 0L48 15L24 30L0 15Z', { size: 9 }),
]);

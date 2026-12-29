// Sequence diagrams of UML: who says what to whom, in time that runs down the page.
import { group, lines, shape, span, stencil, type Draw, type Extras, type Part, type Shape } from './build.ts';
import { container, PLAIN } from './frame.ts';

const LONG = 216, UML = 'uml,sequence', LINE: Extras = { fill: 'none', at: [6, -18, 108, 16], anchor: 'bottom', size: 9, inset: 1, margin: [0, 20, 0, 8] };
// Lines hold on to a lifeline all the way down.
const along = (x: number, from: number): string => [...Array.from({ length: 12 }, (_, i) => `${x} ${Math.round(from + (LONG - from) * (i + 0.5) / 12)}`)].join(',');
const lifeline = (name: string, words: string, draw: Draw, label: string): Shape => group(name, `${UML},lifeline,participant,${words}`, [84, LONG], [{ fill: 'none', dash: 2, draw: `-M42 46V${LONG}` }, { draw }], { keep: [0, 46, 0, 0], at: [0, 30, 84, 16], size: 9, label, points: along(42, 48) });
const message = (name: string, words: string, more: Extras, draw: Draw = '-M0 0H120'): Shape => span(name, `${UML},message,${words}`, [120, 0], draw, { ...LINE, ...more });
const FRAGMENT = { high: 18, keep: [50, 18, 0, 0], head: { ...PLAIN, box: [50, 0, 166, 18], bold: false, size: 9 }, label: '[condition]', points: '' } as const;
const operator = (label: string): Part => ({ box: [0, 0, 48, 18], pin: 'tl', draw: 'M0 0H48V9L39 18H0Z', label: `#${label}`, size: 9, inset: 1 });

export default stencil('uml-sequence', [
  group('Lifeline', `${UML},participant,object`, [96, LONG], [{ fill: 'none', dash: 2, draw: `-M48 32V${LONG}` }, { box: [0, 0, 96, 32], draw: 'B0 0 96 32', label: 'object: Class', size: 9 }], { keep: [0, 32, 0, 0], points: along(48, 34) }),
  lifeline('Actor lifeline', 'person,user', ['O42 6 5', '-M42 11V22M34 15H50M42 22L36 30M42 22L48 30'], 'Actor'),
  lifeline('Boundary lifeline', 'screen,interface', ['O46 15 13', '-M20 4V26M20 15H33'], 'Boundary'),
  lifeline('Control lifeline', 'logic,controller', ['O42 16 13', '-M42 3L47 0M42 3L47 6.500'], 'Control'),
  lifeline('Entity lifeline', 'data,store', ['O42 14 13', '-M28 28H56'], 'Entity'),
  lifeline('Database lifeline', 'data,store,storage', ['M28 5A14 4 0 0 1 56 5V25A14 4 0 0 1 28 25Z', '-M28 5A14 4 0 0 0 56 5'], 'Database'),
  shape('Activation', `${UML},execution,bar,busy`, [10, 72], 'B0 0 10 72', { points: '0 0,10 0,0 18,10 18,0 36,10 36,0 54,10 54,0 72,10 72', at: 'below' }),
  message('Message', 'call,synchronous,request', { end: 4, label: 'message()' }),
  message('Asynchronous message', 'send,signal,event', { end: 12, label: 'message()' }),
  message('Return message', 'reply,answer,response', { end: 12, dash: 2, label: 'result' }),
  message('Create message', 'new,constructor', { end: 12, dash: 2, label: '«create»' }),
  message('Lost message', 'nobody,outside', { end: 4, fill: 'line', keep: [8, 0, 8, 0], label: 'message()' }, ['O{Width-0.0556} {0} 4', '-M0 0H112']),
  message('Found message', 'nobody,outside', { end: 4, fill: 'line', keep: [8, 0, 8, 0], label: 'message()' }, ['O{0.0556} {0} 4', '-M8 0H120']),
  shape('Self message', `${UML},self call,recursion,loop`, [48, 24], '-M0 0H36V24H0', { fill: 'none', end: 4, keep: [0, 0, 12, 0], at: [38, 0, 60, 24], align: 'left', size: 9, inset: 2, label: 'message()', margin: [0, 0, 50, 0], points: '0 0,0 24' }),
  shape('Destruction', `${UML},destroy,end of life,delete,cross`, [18, 18], '-M0 0L18 18M18 0L0 18', { fill: 'none', weight: 1.5, square: true, points: '9 9', at: 'below' }),
  container('Fragment', `${UML},combined,loop,alternative,optional`, [216, 120], { ...FRAGMENT, more: [operator('{=Sheet.1!Prop.Operator}')], data: { Operator: ['loop', 'loop;opt;par;break;critical;seq;strict;neg;assert;ignore;consider'] }, choose: 'Operator' }),
  container('Alternatives', `${UML},combined,if,else,alt`, [216, 144], {
    ...FRAGMENT, more: [operator('alt'), lines('-M0 {Sheet.1!Controls.Else.Y}L216 {Sheet.1!Controls.Else.Y}', { dash: 2 }), { ...PLAIN, box: [0, 72, 216, 18], label: '[else]', size: 9, cells: { PinY: '=Sheet.1!Controls.Else.Y-Height*0.5' } }],
    controls: { Else: ['GUARD(Width*0.5)', 'Height*0.5', 'Where the other way begins'] },
  }),
  group('Reference', `${UML},interaction use,ref,other diagram`, [156, 48], [{ box: [0, 0, 32, 16], fill: 'soft', draw: 'M0 0H32V8L24 16H0Z', keep: [0, 0, 8, 8], label: '#ref', size: 9, inset: 0 }], { draw: 'B0 0 156 48', keep: [32, 16, 0, 0], at: [0, 14, 156, 34], size: 9, label: 'Other sequence' }),
  shape('Divider', `${UML},section,separator`, [216, 20], '-M0 8H72M0 12H72M144 8H216M144 12H216', { fill: 'none', keep: [0, 10, 0, 10], at: [72, 0, 72, 20], size: 9, bold: true, label: 'Later', points: '' }),
  shape('Note', `${UML},comment`, [96, 40], ['M0 0H84L96 12V40H0Z', '-M84 0V12H96'], { keep: [0, 12, 12, 0], align: 'left', size: 9, label: 'Note' }),
]);

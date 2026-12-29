// What happens in a process of BPMN 2.0: a start has one thin ring, what comes in between two, and an end a thick one. A sign
// that is filled is sent, and any other is waited for.
import { entryOf } from '../../core/entries.ts';
import { icon, lines, solid, stencil, type Draw, type Extras, type Part, type Shape } from './build.ts';

// Each sign as it is waited for, and as it is sent where that is not the same filled.
const SIGNS: Readonly<Record<string, readonly [words: string, draw: Draw, sent?: Draw]>> = {
  Message: ['envelope,letter,mail', ['B9.500 12 17 12', '-M9.500 12L18 19L26.500 12'], ['M9.500 11.500H26.500L18 18Z', 'M9.500 13.700L18 20.200L26.500 13.700V24.500H9.500Z']],
  Timer: ['clock,time,wait,date', ['O18 18 9.500', '-M18 18V11.500M18 18H22.500M18 8.500V10M18 26V27.500M8.500 18H10M26 18H27.500']],
  Error: ['lightning,failure,exception', 'M9.500 26.500L14 10.500L20 19L26.500 9.500L22 25.500L16 17Z'],
  Escalation: ['higher,arrow up', 'M18 8.500L25 26L18 19.500L11 26Z'],
  Cancel: ['cross,transaction,abort', 'M11.500 9L18 15.500L24.500 9L27 11.500L20.500 18L27 24.500L24.500 27L18 20.500L11.500 27L9 24.500L15.500 18L9 11.500Z'],
  Compensation: ['undo,rewind,roll back', ['M17.500 11V25L8.500 18Z', 'M26.500 11V25L17.500 18Z']],
  Conditional: ['condition,rule,if,document', ['B11 9.500 14 17', '-M13.500 13H22.500M13.500 16.300H22.500M13.500 19.700H22.500M13.500 23H22.500']],
  Link: ['go to,jump,arrow', 'M9 15H18.500V10.500L27.500 18L18.500 25.500V21H9Z'],
  Signal: ['broadcast,triangle', 'M18 8.500L26.700 24H9.300Z'],
  Multiple: ['several,pentagon', 'M18 8.500L27 15L23.600 25.600H12.400L9 15Z'],
  'Parallel multiple': ['several,all,plus', 'M15.500 9H20.500V15.500H27V20.500H20.500V27H15.500V20.500H9V15.500H15.500Z'],
  Terminate: ['end,stop everything', 'O18 18 10'],
};
const RING = '-O18 18 14.500', GENTLE = 'Sheet.1!User.Gentle', sign = (name: string, isSent: boolean): Part => { const [, draw, sent = draw] = entryOf(SIGNS, name)!; return isSent ? solid(sent) : { fill: 'paper', draw }; };

type Kind = 'start' | 'between' | 'sent' | 'end';
function event(kind: Kind, name: string, sort?: string): Shape {
  const isEnd = kind === 'end', isSent = isEnd || kind === 'sent', isBetween = kind === 'between' || kind === 'sent', waits = !isSent && sort !== undefined && !['Error', 'Cancel', 'Compensation', 'Link'].includes(sort);
  const more: Extras = {
    draw: isEnd ? 'O18 18 16.500' : 'O18 18 17.500', size: 9, points: '18 0,36 18,18 36,0 18', ...(isEnd && { weight: 3 }),
    // Those that can come while something else goes on without ending it have rings of dashes then
    ...(waits && { toggle: { 'Does not interrupt': 'User.Gentle' }, user: { Gentle: 0 }, cells: { LinePattern: '=IF(User.Gentle,2,1)' } }),
  };
  return icon(name, `bpmn,business process,event,circle,${isEnd ? 'end,result' : isBetween ? `intermediate,${isSent ? 'throw,send' : 'catch,wait,boundary'}` : 'start,trigger'}${sort ? `,${entryOf(SIGNS, sort)![0]}` : ''}`, [36, 36], [...(isBetween ? [lines(RING, waits ? { cells: { LinePattern: `=IF(${GENTLE},2,1)` } } : {})] : []), ...(sort ? [sign(sort, isSent)] : [])], more);
}

export default stencil('bpmn-events', [
  event('start', 'Start event'),
  ...['Message', 'Timer', 'Conditional', 'Signal', 'Multiple', 'Parallel multiple'].map((sort) => event('start', `${sort} start event`, sort)),
  event('sent', 'Intermediate event'),
  ...['Message', 'Timer', 'Conditional', 'Signal', 'Error', 'Escalation', 'Cancel', 'Compensation', 'Link', 'Multiple', 'Parallel multiple'].map((sort) => event('between', `${sort} catch event`, sort)),
  ...['Message', 'Signal', 'Escalation', 'Compensation', 'Link', 'Multiple'].map((sort) => event('sent', `${sort} throw event`, sort)),
  event('end', 'End event'),
  ...['Message', 'Error', 'Escalation', 'Cancel', 'Compensation', 'Signal', 'Multiple'].map((sort) => event('end', `${sort} end event`, sort)),
  event('end', 'Terminate end event', 'Terminate'),
]);

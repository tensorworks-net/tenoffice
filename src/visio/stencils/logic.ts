// Logic gates by the shapes of ANSI and the boxes of IEC, and what is built of them.
import { connector, icon, lines, shape, stencil, type Draw, type Extras, type Part, type Shape } from './build.ts';

const L = 'logic,digital,circuit,boolean', TWO = '0 12,0 36,72 24', ONE = '0 24,72 24', IN = '-M0 12H16M0 36H16', PIN = (from: number): string => `-M${from} 24H72`;
const AND = 'M16 4H34A20 20 0 0 1 34 44H16Z', OR = 'M12 4C30 4 46 8 58 24C46 40 30 44 12 44C19 31 19 17 12 4Z', NOT = 'M16 6L52 24L16 42Z';
const gate = (name: string, words: string, body: Draw, leads: readonly string[], more: Extras = {}): Shape => icon(name, `${L},gate,${words}`, [72, 48], [...[body].flat() as readonly string[], ...leads], { size: 9, line: 'open', points: TWO, ...more });
const bubble = (x: number): string => `O${x} 24 3.500`;
const boxed = (name: string, words: string, label: string, isNot = false): Shape => shape(name, `${L},gate,iec,box,${words}`, [72, 48], ['B16 0 36 48', ...(label === '1' ? ['-M0 24H16'] : [IN]), ...(isNot ? [bubble(55.5), PIN(59)] : [PIN(52)])], { square: true, line: 'open', at: [16, 0, 36, 24], size: 12, inset: 2, label, points: label === '1' ? ONE : TWO });
const label = (x: number, y: number, text: string, more: Part = {}): Part => ({ fill: 'none', line: 'none', box: [x, y, 22, 14], label: text, size: 9, inset: 0, align: 'left', ...more });
const NOT_Q = 'not Q';
const block = (name: string, words: string, left: readonly string[], right: readonly string[], clock?: number): Shape => {
  const at = (i: number, count: number): number => 84 * (i + 1) / (count + 1), pins = `${left.map((_, i) => `0 ${at(i, left.length)}`).join(',')},${right.map((_, i) => `84 ${at(i, right.length)}`).join(',')}`;
  return icon(name, `${L},${words}`, [84, 84], [
    lines(`-${left.map((_, i) => `M0 ${at(i, left.length)}H12`).join('')}${right.map((_, i) => `M72 ${at(i, right.length)}H84`).join('')}${clock === undefined ? '' : `M12 ${at(clock, left.length) - 5}L20 ${at(clock, left.length)}L12 ${at(clock, left.length) + 5}`}`),
    ...left.flatMap((text, i) => (text ? [label(i === clock ? 22 : 15, at(i, left.length) - 7, text)] : [])), ...right.map((text, i) => label(48, at(i, right.length) - 7, text === NOT_Q ? 'Q' : text, { align: 'right' })),
    ...right.flatMap((text, i) => (text === NOT_Q ? [lines(`-M63 ${at(i, right.length) - 5.500}H69`)] : [])),
  ], { draw: 'B12 0 60 84', line: 'open', size: 9, points: pins });
};

export default stencil('logic', [
  gate('AND gate', 'and,all', AND, [IN, PIN(54)]),
  gate('NAND gate', 'nand,not and', [AND, bubble(57.5)], [IN, PIN(61)]),
  gate('OR gate', 'or,any', OR, ['-M0 12H15.400M0 36H15.400', PIN(58)]),
  gate('NOR gate', 'nor,not or', [OR, bubble(61.5)], ['-M0 12H15.400M0 36H15.400', PIN(65)]),
  gate('XOR gate', 'xor,exclusive or,different', OR, ['-M6 4C13 17 13 31 6 44M0 12H9.400M0 36H9.400', PIN(58)]),
  gate('XNOR gate', 'xnor,exclusive nor,same', [OR, bubble(61.5)], ['-M6 4C13 17 13 31 6 44M0 12H9.400M0 36H9.400', PIN(65)]),
  gate('Inverter', 'not,negate', [NOT, bubble(55.5)], ['-M0 24H16', PIN(59)], { points: ONE }),
  gate('Buffer', 'driver,amplify', NOT, ['-M0 24H16', PIN(52)], { points: ONE }),
  gate('Three-state buffer', 'tri-state,enable,driver', NOT, ['-M0 24H16M34 0V15', PIN(52)], { points: `${ONE},34 0` }),
  gate('AND gate with three inputs', 'and,all', AND, ['-M0 12H16M0 24H16M0 36H16', PIN(54)], { points: '0 12,0 24,0 36,72 24' }),
  gate('OR gate with three inputs', 'or,any', OR, ['-M0 12H15.400M0 24H17.200M0 36H15.400', PIN(58)], { points: '0 12,0 24,0 36,72 24' }),
  boxed('AND gate, IEC', 'and,all', '&'),
  boxed('NAND gate, IEC', 'nand,not and', '&', true),
  boxed('OR gate, IEC', 'or,any', '≥1'),
  boxed('NOR gate, IEC', 'nor,not or', '≥1', true),
  boxed('XOR gate, IEC', 'xor,exclusive or', '=1'),
  boxed('Inverter, IEC', 'not,negate', '1', true),
  block('D flip-flop', 'memory,register,latch', ['D', ''], ['Q', NOT_Q], 1),
  block('JK flip-flop', 'memory,register', ['J', '', 'K'], ['Q', NOT_Q], 1),
  block('T flip-flop', 'memory,toggle,counter', ['T', ''], ['Q', NOT_Q], 1),
  block('SR latch', 'memory,set,reset', ['S', 'R'], ['Q', NOT_Q]),
  block('Full adder', 'sum,carry,arithmetic', ['A', 'B', 'Cin'], ['S', 'Cout']),
  icon('Multiplexer', `${L},mux,select,switch`, [60, 84], [lines('-M0 18H12M0 34H12M0 50H12M0 66H12M48 42H60M30 77V84')], { draw: 'M12 0L48 14V70L12 84Z', line: 'open', size: 9, at: [14, 28, 32, 28], label: 'MUX', points: '0 18,0 34,0 50,0 66,60 42,30 84' }),
  icon('Demultiplexer', `${L},demux,select,switch,decoder`, [60, 84], [lines('-M48 18H60M48 34H60M48 50H60M48 66H60M0 42H12M30 77V84')], { draw: 'M48 0L12 14V70L48 84Z', line: 'open', size: 9, at: [14, 28, 32, 28], label: 'DEMUX', inset: 0, points: '60 18,60 34,60 50,60 66,0 42,30 84' }),
  shape('Input', `${L},signal,terminal,pin`, [48, 20], 'M0 0H38L48 10L38 20H0Z', { keep: [0, 0, 10, 0], at: [0, 0, 42, 20], size: 9, label: 'In', points: '48 10' }),
  shape('Output', `${L},signal,terminal,pin`, [48, 20], 'M10 0H48V20H10L0 10Z', { keep: [10, 0, 0, 0], at: [6, 0, 42, 20], size: 9, label: 'Out', points: '0 10' }),
  icon('Clock signal', `${L},oscillator,square wave,pulse`, [48, 30], ['B0 0 36 30', '-M5 21H11V9H18V21H25V9H31M36 15H48'], { line: 'open', size: 9, points: '48 15' }),
  connector('Signal line', `${L},wire,connection`, { size: 9 }),
]);

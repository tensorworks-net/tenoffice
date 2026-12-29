// Tables and how they belong together, with the feet of crows: a foot is many, a bar is one, a circle is none.
import { connector, group, shape, stencil, type Extras, type Part, type Shape } from './build.ts';

const W = 144, HEAD = 22, ROW = 17, ER = 'database,erd,entity relationship';
const row = (i: number, key: string, name: string, more: Part = {}): readonly Part[] => [
  { box: [0, HEAD + ROW * i, 30, ROW], draw: `B0 0 30 ${ROW}`, label: key, size: 8, inset: 0, bold: true, cells: { PinX: '=Sheet.1!User.Fix*0.20833', Width: '=Sheet.1!User.Fix*0.41667' }, ...more },
  { box: [30, HEAD + ROW * i, W - 30, ROW], draw: `B0 0 ${W - 30} ${ROW}`, label: name, align: 'left', size: 9, inset: 3, ...more },
];
function table(name: string, words: string, title: string, rows: readonly (readonly [string, string])[], more: Extras = {}): Shape {
  return group(name, `${ER},table,${words}`, [W, HEAD + ROW * rows.length], [{ box: [0, 0, W, HEAD], fill: 'soft', draw: `B0 0 ${W} ${HEAD}`, label: `#${title}`, size: 10, inset: 2 }, ...rows.flatMap(([key, label], i) => row(i, key, label))], { keep: [30, HEAD, 0, 0], ...more });
}
// What stands at the ends, by Visio's numbers.
const ONE = 25, MANY = 27, SOME = 28, ANY = 29, MAYBE = 30, ENDS = { endSize: 3 } as const;
const between = (name: string, words: string, begin: number, end: number, more: Extras = {}): Shape => connector(name, `${ER},relationship,line,${words}`, { begin, end, ...ENDS, size: 9, ...more });
// The same by names, for the line whose ends are chosen.
const ENDING = 'one;zero or one;one or many;zero or many;many;plain', endFor = (key: string): string => `INDEX(LOOKUP(Prop.${key},Prop.${key}.Format),"${[ONE, MAYBE, SOME, ANY, MANY, 0].join(';')}")`;

export default stencil('crows-foot', [
  table('Table', 'entity,columns,primary key,foreign key', 'Table', [['PK', 'id'], ['FK', 'other_id'], ['', 'name']]),
  table('Small table', 'entity,columns', 'Table', [['PK', 'id'], ['', 'name']]),
  table('Large table', 'entity,columns', 'Table', [['PK', 'id'], ['FK1', 'first_id'], ['FK2', 'second_id'], ['U', 'code'], ['', 'name'], ['', 'created_at']]),
  table('Junction table', 'linking,associative entity,many to many', 'Table_Table', [['PK, FK', 'first_id'], ['PK, FK', 'second_id']]),
  group('Table with types', `${ER},entity,columns,data types`, [180, 73], [{ box: [0, 0, 180, HEAD], fill: 'soft', draw: `B0 0 180 ${HEAD}`, label: '#Table', size: 10, inset: 2 },
    ...[['id', 'integer'], ['name', 'varchar(80)'], ['created_at', 'timestamp']].flatMap(([name, type], i): readonly Part[] => [{ box: [0, HEAD + ROW * i, 96, ROW], draw: `B0 0 96 ${ROW}`, label: name!, align: 'left', size: 9, inset: 3 }, { box: [96, HEAD + ROW * i, 84, ROW], draw: `B0 0 84 ${ROW}`, label: type!, align: 'left', size: 9, inset: 3 }])], { keep: [0, HEAD, 0, 0] }),
  group('Table row', `${ER},column,field,attribute`, [W, ROW], [{ box: [0, 0, 30, ROW], draw: `B0 0 30 ${ROW}`, size: 8, inset: 0, bold: true, label: 'FK' }, { box: [30, 0, W - 30, ROW], draw: `B0 0 ${W - 30} ${ROW}`, label: 'column', align: 'left', size: 9, inset: 3 }], { keep: [30, 0, 0, 0], points: `0 ${ROW / 2},${W} ${ROW / 2}` }),
  shape('Entity', `${ER},name only,box`, [108, 42], 'B0 0 108 42', { size: 10, bold: true, label: 'Entity' }),
  group('View', `${ER},query,virtual table`, [W, 56], [{ box: [0, 0, W, HEAD], fill: 'soft', dash: 2, draw: `B0 0 ${W} ${HEAD}`, label: '«view» Name', size: 10, inset: 2 }, { box: [0, HEAD, W, 34], dash: 2, draw: `B0 0 ${W} 34`, label: 'first\nsecond', align: 'left', size: 9, inset: 3 }], { keep: [0, HEAD, 0, 0] }),
  between('One to many', 'exactly one,crow\'s foot', ONE, SOME),
  between('One to zero or many', 'none or many,zero,optional,crow\'s foot', ONE, ANY),
  between('One to one', 'exactly one', ONE, ONE),
  between('One to zero or one', 'zero,optional', ONE, MAYBE),
  between('Many to many', 'crow\'s foot', SOME, SOME),
  between('Many to many, optional', 'any number,many,zero,crow\'s foot', ANY, ANY),
  between('Weak one to zero or many', 'dashed,non-identifying,crow\'s foot', ONE, ANY, { dash: 2 }),
  between('Weak one to zero or one', 'dashed,non-identifying', ONE, MAYBE, { dash: 2 }),
  between('Simple one to many', 'plain,crow\'s foot', 0, MANY),
  connector('Relationship', `${ER},line,choose ends`, { ...ENDS, size: 9, data: { Begins: ['one', ENDING], Ends: ['zero or many', ENDING] }, choose: 'Begins,Ends', cells: { BeginArrow: `=${endFor('Begins')}`, EndArrow: `=${endFor('Ends')}` } }),
]);

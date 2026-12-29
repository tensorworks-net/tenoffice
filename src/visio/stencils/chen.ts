// Entities and relationships as Chen drew them: a box is a thing, a diamond what it has to do with another, and an ellipse
// something that is known of it.
import { connector, shape, stencil, type Extras } from './build.ts';

const ER = 'database,erd,entity relationship,chen', TEXT: Extras = { size: 10 }, OVAL: Extras = { ...TEXT, at: [10, 5, 76, 26] };


export default stencil('chen', [
  shape('Entity', `${ER},thing,box`, [96, 48], 'B0 0 96 48', { ...TEXT, label: 'Entity' }),
  shape('Weak entity', `${ER},double box,depends`, [96, 48], ['B0 0 96 48', '-B4 4 88 40'], { ...TEXT, keep: [4, 4, 4, 4], label: 'Entity' }),
  shape('Associative entity', `${ER},diamond in a box,linking`, [96, 54], ['B0 0 96 54', '-M48 0L96 27L48 54L0 27Z'], { ...TEXT, label: 'Entity' }),
  shape('Relationship', `${ER},diamond,verb`, [96, 54], 'M48 0L96 27L48 54L0 27Z', { ...TEXT, at: [16, 12, 64, 30], label: 'has' }),
  shape('Identifying relationship', `${ER},double diamond,weak`, [96, 54], ['M48 0L96 27L48 54L0 27Z', '-M48 5L87 27L48 49L9 27Z'], { ...TEXT, at: [18, 13, 60, 28], label: 'has' }),
  shape('Attribute', `${ER},property,ellipse`, [96, 36], 'O48 18 48 18', { ...OVAL, label: 'Attribute' }),
  shape('Key attribute', `${ER},primary,identifier,underlined`, [96, 36], 'O48 18 48 18', { ...OVAL, label: 'Key', underlined: true }),
  shape('Partial key', `${ER},weak key,discriminator,dashed underline`, [96, 36], ['O48 18 48 18', '-M34 25H38M41 25H45M48 25H52M55 25H59M62 25H64'], { ...OVAL, label: 'Key' }),
  shape('Multivalued attribute', `${ER},several values,double ellipse`, [96, 36], ['O48 18 48 18', '-O48 18 44 14'], { ...OVAL, label: 'Attribute' }),
  shape('Derived attribute', `${ER},calculated,dashed ellipse`, [96, 36], 'O48 18 48 18', { ...OVAL, dash: 2, label: 'Attribute' }),
  shape('Specialization', `${ER},is a,generalization,inheritance,triangle`, [60, 48], 'M30 0L60 48H0Z', { ...TEXT, at: [10, 18, 40, 28], label: 'is a', points: '30 0,30 48,15 48,45 48,15 24,45 24' }),
  shape('Union', `${ER},category,disjoint,overlap,circle`, [28, 28], 'O14 14 14', { square: true, inset: 0, size: 10, label: 'd' }),
  connector('Link', `${ER},line,partial`, { size: 9 }, 'straight'),
  connector('Link with a number', `${ER},line,cardinality,one,many`, { size: 9, label: 'n' }, 'straight'),
  connector('Total participation', `${ER},double line,every`, { weight: 3, size: 9, cells: { CompoundType: 1 } }, 'straight'),
]);

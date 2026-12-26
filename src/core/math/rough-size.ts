// About how large an equation is, for those who write files and have no fonts: within a fifth, for what is usual.
import { maxOf } from '../lists.ts';
import { classOf } from './characters.ts';
import { isStructure, partsOf, type Equation, type MathNode, type Row, type Structure } from './model.ts';

export interface RoughSize {
  readonly width: number;
  readonly height: number;
}

export function roughSize({ lines }: Equation, size: number): RoughSize {
  const { width, height } = above(lines.map(row));
  return { width: Math.max(width, 0.5) * size, height: Math.max(height, 1) * size };
}

// All in ems from here on.
const NOTHING: RoughSize = { width: 0, height: 0 }, LINE = 0.95, SCRIPT = 0.6, RAISED = 0.4, BRACKET = 0.33, GAP = 0.9;
const beside = (sizes: readonly RoughSize[]): RoughSize => sizes.reduce((sum, { width, height }) => ({ width: sum.width + width, height: Math.max(sum.height, height) }), NOTHING);
const above = (sizes: readonly RoughSize[]): RoughSize => sizes.reduce((sum, { width, height }) => ({ width: Math.max(sum.width, width), height: sum.height + height }), NOTHING);
const wider = ({ width, height }: RoughSize, by: number, higher = 0): RoughSize => ({ width: width + by, height: height + higher });
const small = ({ width, height }: RoughSize): RoughSize => ({ width: width * SCRIPT, height: height * SCRIPT });

const row = (nodes: Row): RoughSize => beside(nodes.map(node));
const node = (one: MathNode): RoughSize => (one.type === 'run' ? { width: Array.from(one.text, widthOf).reduce((sum, width) => sum + width, 0), height: LINE } : isStructure(one) ? structure(one) : NOTHING);

const WIDTHS: Readonly<Record<string, number>> = { binary: 0.75, relation: 0.75, operator: 0.8, open: 0.33, close: 0.33, punctuation: 0.35, space: 0.2 };
const widthOf = (character: string): number => WIDTHS[classOf(character)] ?? (/[mwMW]/.test(character) ? 0.75 : /[ijltI]/.test(character) ? 0.3 : /\p{Lu}/u.test(character) ? 0.65 : 0.48);

function structure(one: Structure): RoughSize {
  switch (one.type) {
    case 'fraction': return one.kind === 'linear' || one.kind === 'skewed' ? wider(beside([row(one.numerator), row(one.denominator)]), 0.4) : wider(above([row(one.numerator), row(one.denominator)]), 0.15, 0.1);
    case 'radical': return wider(row(one.base), 0.6, 0.1);
    case 'script': case 'preScript': {
      const scripts = [one.sub, one.sup].flatMap((part) => (part?.length ? [small(row(part))] : [])), base = row(one.base);
      return { width: base.width + above(scripts).width, height: base.height + scripts.length * RAISED * SCRIPT };
    }
    case 'nary': {
      const limits = [one.sub, one.sup].filter(({ length }) => length).map((part) => small(row(part))), sign = above([...limits, { width: 0.8, height: 1.3 }]);
      return beside([one.limits === 'beside' ? { ...sign, height: 1.4 } : sign, row(one.base)]);
    }
    case 'delimiter': return wider(beside(one.parts.map(row)), BRACKET * (one.parts.length + 1));
    case 'matrix': {
      const columns = maxOf(one.rows.map(({ length }) => length), 0), cells = one.rows.map((each) => each.map(row));
      const widths = Array.from({ length: columns }, (_, i) => maxOf(cells.map((each) => each[i]?.width ?? 0), 0));
      return { width: widths.reduce((sum, width) => sum + width, 0) + GAP * Math.max(columns - 1, 0), height: above(cells.map(beside)).height * 1.1 };
    }
    case 'array': return above(one.rows.map(row));
    case 'limit': return above([row(one.base), small(row(one.limit))]);
    case 'group': return wider(row(one.base), 0, 0.25);
    default: return beside(partsOf(one).map(row));
  }
}

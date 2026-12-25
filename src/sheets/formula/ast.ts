// What a formula says, as a tree. Places are where the formula names them; `compile.ts` makes them relative to the
// formula's cell. Spaces are kept, so that printing a tree gives back what was typed.
import type { ErrorCode } from '../model.ts';
import type { Area, SheetPrefix } from '../refs.ts';

export type Node = (
  | { readonly type: 'number'; readonly value: number; readonly text?: string }  // `text`: as typed, if not the usual way
  | { readonly type: 'text'; readonly value: string }
  | { readonly type: 'logical'; readonly value: boolean }
  | { readonly type: 'error'; readonly value: ErrorCode; readonly text?: string } // 'Sheet1!#REF!'
  | { readonly type: 'missing' }                                                 // an argument that was left out
  | { readonly type: 'array'; readonly rows: readonly (readonly Constant[])[] }
  | AreaNode
  | NameNode
  | TableNode
  | { readonly type: 'unary'; readonly operator: '-' | '+' | '@'; readonly operand: Node }
  | { readonly type: 'postfix'; readonly operator: '%' | '#'; readonly operand: Node }
  | { readonly type: 'binary'; readonly operator: BinaryOperator; readonly left: Node; readonly right: Node }
  | { readonly type: 'parentheses'; readonly inner: Node }
  | CallNode
) & Spaces;

export interface Spaces {
  readonly before?: string;                // white space in front of it, and behind
  readonly after?: string;
}

export type Constant = number | string | boolean | { readonly error: ErrorCode };

// `:` joins two places to a range, ` ` is what two ranges share, `,` both of them.
export type BinaryOperator = ':' | ' ' | ',' | '^' | '*' | '/' | '+' | '-' | '&' | '=' | '<>' | '<' | '<=' | '>' | '>=';

// B2, B2:C9, B:C, 2:9
export type AreaNode = { readonly type: 'area' } & Area;

export type TablePart = '#All' | '#Data' | '#Headers' | '#Totals' | '#This Row';

// Table1[[#Headers],[A]:[B]], [@Col]
export interface TableNode {
  readonly type: 'table';
  readonly table?: string;                 // absent: the one the formula is in
  readonly sheet?: SheetPrefix;
  readonly parts: readonly TablePart[];
  readonly from?: string;                  // the first column; absent: all
  readonly to?: string;
  readonly text?: string;                  // as it was written
}

export interface NameNode {
  readonly type: 'name';
  readonly name: string;
  readonly sheet?: SheetPrefix;
  readonly quoted?: boolean;               // [3]!'any text', of what comes by DDE
  readonly prefix?: string;                // files mark what LET and LAMBDA name with '_xlpm.'
}

export interface CallNode {
  readonly type: 'call';
  readonly name?: string;                  // without prefixes such as _xlfn.
  readonly callee?: Node;                  // instead of a name: LAMBDA(x,x)(1)
  readonly prefix?: string;                // '_xlfn.', or a sheet or workbook the function is in
  readonly args: readonly Node[];
  readonly inside?: string;                // white space between the parentheses when there are no arguments
}

type Binary = Node & { readonly type: 'binary' };

// 1+2+3 is a tree that leans to the left: what it begins with, and its operations in the order in which they are done.
// Formulas may have thousands of them, too many for functions that call themselves for each.
export function chain(node: Binary, goesOn: (inner: Binary) => boolean = () => true): { readonly first: Node; readonly operations: readonly Binary[] } {
  const operations = [node];
  let first = node.left;
  while (first.type === 'binary' && goesOn(first)) {
    operations.push(first);
    first = first.left;
  }
  return { first, operations: operations.reverse() };
}

export const joinsPlaces = (operator: BinaryOperator): operator is ':' | ' ' | ',' => operator === ':' || operator === ' ' || operator === ',';

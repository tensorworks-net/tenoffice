// Changes in an equation, for the tests of what random hands do.
import { fraction, insertCells, matrix, radical, script } from './structures.ts';
import type { MathChange } from './rows.ts';
import { deleteText, insertStructure, insertText } from './typing.ts';

export const EQUATIONS: readonly (readonly [string, MathChange])[] = [
  ['fraction', insertStructure(fraction())], ['root', insertStructure(radical())], ['power', insertStructure(script('sup'))], ['matrix', insertStructure(matrix(2, 2))],
  ['row below', insertCells('below')], ['text', insertText('ab')], ['delete', deleteText(false)],
];

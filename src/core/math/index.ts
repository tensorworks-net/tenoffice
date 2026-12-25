// Equations. Documents keep them as OMML, the markup of Office; this reads it to a model for layout and editing, and
// writes it again. Editing is a module of its own, core/math/edit.
//
//   const equation = fromLatex('\\frac{a}{b}');       // or typed: { lines: [fromLinear('a/b')] }
//   insertEquation(document, selection, equationText(equation));                         (word/edit)
//   layoutEquation(equationIn(embed), { fonts, style, display: true, width }).scene;
//
// Objects of the Equation Editor and MathType have to become such equations before anybody can edit them:
//
//   readEquationObject(document.media[drawing.data].data)
export { equationIn, equationText, readEquation, writeEquation } from './omml.ts';
export { equationOf, mathRun, nodesIn, partsOf, rowAt, structureAt } from './model.ts';
export type {
  Accent, Bar, BorderBox, Box, Delimiter, Equation, EquationArray, Fraction, GroupCharacter, Justify, Kept, LetterScript, LetterStyle, Limit, MathFunction, MathNode, MathParagraph, MathPlace, MathRun,
  Matrix, MatrixColumns, Nary, Phantom, PreScript, Radical, Row, RowPath, Script, Structure,
} from './model.ts';
export { DEFAULT_SETTINGS, readMathSettings, type MathSettings } from './settings.ts';
export { layoutEquation, type EquationLayout, type EquationOptions, type EquationPiece } from './layout.ts';
export { equationCaret, equationPlaceAt, equationSelection, setEquations, type EquationPlace } from './in-text.ts';
export { caretAt, movePlace, nextPlace, placeAt, selectionRects, type MathDirection, type MathSelection } from './caret.ts';
export { fromLinear } from './linear/read.ts';
export { toLinear, type LinearOptions } from './linear/write.ts';
export { fromLatex, isLatex } from './latex/read.ts';
export { toLatex } from './latex/write.ts';
export { fromMathML, toMathML } from './mathml.ts';
export { ENGLISH, toSpeech, type MathWords } from './speech.ts';
export { readEquationObject } from './mtef/read.ts';

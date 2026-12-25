// Equations. Documents keep them as OMML, the markup of Office; this reads it to a model for layout, and writes it again:
//
//   layoutEquation(equationIn(embed), { fonts, style, display: true, width }).scene;
//
// The rest are modules of their own, for those who want them: core/math/edit for editing, linear and latex for equations
// that are typed, mathml for web pages, speech for those who listen, and mtef for the objects of older programs.
//
//   insertEquation(document, selection, equationText(fromLatex('\\frac{a}{b}')));                (word/edit)
export { equationIn, equationText, readEquation, writeEquation } from './omml.ts';
export { equationOf, mathRun, nodesIn, partsOf, rowAt, structureAt } from './model.ts';
export type {
  Accent, Bar, BorderBox, Box, Delimiter, Equation, EquationArray, Fraction, GroupCharacter, Justify, Kept, LetterScript, LetterStyle, Limit, MathFunction, MathNode, MathParagraph, MathPlace, MathRun,
  Matrix, MatrixColumns, Nary, Phantom, PreScript, Radical, Row, RowPath, Script, Structure,
} from './model.ts';
export { DEFAULT_SETTINGS, readMathSettings, type MathSettings } from './settings.ts';
export { layoutEquation, type EquationLayout, type EquationOptions, type EquationPiece } from './layout.ts';
export { equationCaret, equationMove, equationPlaceAt, equationSelection, setEquations, type EquationPlace } from './in-text.ts';
export { caretAt, movePlace, nextPlace, placeAt, selectionRects, type MathDirection, type MathSelection } from './caret.ts';

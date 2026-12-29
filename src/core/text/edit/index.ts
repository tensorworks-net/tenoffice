// Editing rich text, for all applications: commands take a document and a selection and give operations and a selection,
// see "Editing" in docs/architecture.md.
export { align, pairAlike, withoutChance } from './align.ts';
export { changeCase, type LetterCase } from './case.ts';
export { textProblems, type TextProblem } from './check.ts';
export { PLAIN, type TextContext } from './context.ts';
export { countText, type TextCount } from './count.ts';
export { deleteBackward, deleteForward, deleteSelection, deletion, difference, lastMark, lookOf, withoutMarker } from './delete.ts';
export { find, findNext, replace, type Match, type Query, type Replacement } from './find.ts';
export {
  clearFormatting, formatParagraphRanges, formatParagraphs, formatRanges, formatText, formattingOf, isOn, plainCharacter, plainParagraph, removeAll, toggleText, TOGGLES,
  type Formatting, type Shared, type Toggle,
} from './format.ts';
export { anythingBefore, lettersOf, MARKER, OBJECT } from './letters.ts';
export { resizeText, toggleBullets } from './lists.ts';
export { linkAt, setLink, type LinkAt } from './links.ts';
export { isMarker, markersIn, pairAround, type Markers, type Pair } from './markers.ts';
export { move, moveOffset, selectAll, selectParagraphs, selectWord, stepFrom, type Direction, type Unit } from './move.ts';
export { applyLook, copyLook, similarText, type TextLook } from './painter.ts';
export {
  deltaOf, edited, insertedLength, insertion, newMark, newParagraph, newText, omit, paragraphsIn, piecesIn, type Insertion, type ParagraphAt, type Piece, type Splice, Splices, endedItems,
} from './pieces.ts';
export { CAPITALS, EMPHASIS, handsOf, inputRule, LETTER_RULES, replacing, type InputRule, type LetterRule, type RuleHands, type Typed } from './rules.ts';
export { blockAt, caret, equationOf, isCaret, isUnmarkedEnd, keeping, mapSelection, paragraphEnd, rangeOf, select, selectOf, settle, textOf, type TextEdit, type TextRange, type TextSelection } from './selection.ts';
export { isWords, putWords, selectGap, spacesFor, withGap, type Spaces } from './spacing.ts';
export { moveStretch, type Moved } from './stretch.ts';
export { insertEmbed, insertFragment, propsAt, splitParagraph, typeText } from './type.ts';
export { textsIn, type TextAt } from './walk.ts';

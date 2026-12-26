// The cascade of Word's styles: what paragraphs, runs and tables finally look like, and the numbers of lists. Everything
// here is a function of the document and remembered by the identity of what it was asked for:
//
//   const cells = resolveTable(document, table);                          styles, conditions and own properties of a table
//   const paragraph = resolveParagraph(document, block.props, cell.place);  `place` for paragraphs in a table's cell
//   const { style, props } = resolveRun(document, inline.props, paragraph); a TextStyle for layout, and all properties
//   const own = resolveCharacter(document, inline.props, paragraph);       only the properties
//   const mark = resolveRun(document, block.mark ?? {}, paragraph);
//   const links = plainLinksOf(document, document.body);                  which contents of its paragraphs do not look like the
//                                                                        links they are: resolveRun(document, withoutStyle(props), …)
//   const labels = labelsOf(document, document.body);                     the numbers and bullets of its paragraphs
export { resolveCharacter, themeFont } from './character.ts';
export { shadingColor } from './color.ts';
export { withLetters } from './letters.ts';
export { NOTHING } from './nothing.ts';
export { formatNumber } from './number-format.ts';
export { plainLinksOf, withoutStyle, type PlainLinks } from './links.ts';
export { LabelCounter, labelsOf, writeLabel, type Label, type TextLabels } from './numbering.ts';
export { listOf, placeWith, resolveParagraph, type Place, type ResolvedParagraph } from './paragraph.ts';
export { resolveNumber, resolveRun, type ResolvedRun } from './run.ts';
export { definitionOf, isOlder, isOn, styleSheet, type StyleSheet } from './styles.ts';
export { retyped, withRows } from './retyped.ts';
export { resolveTable, tableRows, type ResolvedCell, type ResolvedRow, type ResolvedTable } from './table.ts';

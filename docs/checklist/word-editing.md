# Editing Word documents (`core/text/edit`, `word/edit`)

What Word's own commands do, by its ribbon and its keyboard, as functions that give operations ("Editing" in architecture.md).
`word/edit/word.fuzz.test.ts` tries all of them at random on small documents, alone, tracked, and by two people at once;
`test/word-editing.corpus.ts` on the documents of the corpus.

## Text (`core/text/edit`, all applications)

- [x] Typing: new text looks like the letter before it, at the start of a paragraph like the one after it, in an empty one like its mark; links do not go on past their ends
- [x] Formatting chosen at a caret, for what is typed next (`selection.pending`)
- [x] Enter: divides, the style that follows at the end, an empty list item leaves the list, an empty paragraph after a heading
- [x] Backspace and Delete by letter (grapheme cluster), word, paragraph, to the end of the text; joining paragraphs, across tables and objects
- [x] Pairs of markers (fields, bookmarks, comments, controls) are never torn apart; pairs with nothing left in them go, but for bookmarks and controls
- [x] Moving and selecting by letter, word, paragraph, text; word, paragraph and everything selected
- [x] Formatting on and off with mixed selections, what is in force over a selection and what is mixed; clearing it; upper, lower, title, sentence and toggled case
- [x] Find and replace: case, whole words, regular expressions with groups, by formatting, across runs, in all texts of a document or one of them
- [x] Pieces of other texts put in, taken out
- [-] Moving up and down by lines, to the end of a line: a matter of the layout (`word/layout`, `positions`)

## Paragraphs, styles, lists

- [x] Paragraph formatting, indenting by steps, larger and smaller text in Word's steps
- [x] Styles: apply (paragraph, character, table, linked ones), create from the selection, change, update from the selection, remove
- [x] Lists: bullets, numbers, outlines on and off, going on with the list next to it, levels in and out, start again, continue, change of a level's format
- [ ] Indenting a whole list by dragging its first item: `indentList` with the whole list selected does the same
- [-] Lists of checkboxes: Word has none; `insertControl` makes checkboxes
- [x] Drop caps, in the text and in the margin
- [x] Tabs: Tab and Shift+Tab indent items and paragraphs, go from cell to cell, add a row at the end
- [x] Sorting paragraphs and rows, by several columns, as text, numbers or dates

## Tables

- [x] Insert, delete, take apart at a row, text to table and back
- [x] Cells selected as rectangles, with all of every merged cell; rows, columns, the whole table
- [x] Rows and columns: insert, delete, move, also where cells are merged across them
- [x] Merge, split, take apart
- [x] Widths by column and by edge, even columns and rows, fit to content, window or fixed
- [x] Borders by side, shading, alignment, margins and all other properties of tables, rows and cells
- [ ] Deleting or inserting single cells and shifting the others

## Sections and pages

- [x] Section breaks of every kind, in and out; page, column and line breaks
- [x] Size, margins, orientation, columns, page numbers, line numbers, borders for a section, from here on, or everywhere
- [x] Headers and footers: made, linked to the section before, removed; first, odd and even pages. A section that goes leaves its headers to the one that takes its text
- [x] Watermarks of text and pictures, in all headers
- [x] Page color
- [-] Cover pages and other building blocks: templates of Word's own; `paste` puts in any document

## Objects

- [x] Pictures, shapes, text boxes, charts: insert, in the line or floating, wrapping, position, moving the anchor, delete, in front and behind. Size, rotation and all else by `core/drawing/edit` through `inText`
- [x] Links: on a selection, new, changed, removed, also those that are fields
- [x] Bookmarks
- [x] Footnotes and endnotes: insert (in the text itself only), marks of their own, from the number to the note and back, next, convert, how they are numbered
- [x] Comments: on a selection, a word, cells; answers, resolving, deleting with their markers, next
- [x] Fields: insert, what they say worked out by `word/fields`, bring up to date, lock, make text of them; page numbers, captions, cross references, tables of contents
- [ ] Indexes and tables of authorities: their fields can be inserted (`insertField`), marking entries has no command of its own
- [x] Content controls: insert around text or paragraphs, checkboxes, lists, dates, remove. The fields of old forms
- [ ] Repeating sections: another one put in
- [x] Equations inserted and replaced as OMML. Editing within them is `core/math/edit`, and what it tracks is accepted and rejected here
- [x] Document properties, settings

## Tracked changes

- [x] With tracking on, what is deleted stays and is marked, what is new is signed; one's own new text is just deleted
- [x] Formatting of text, paragraphs, tables, rows, cells and sections remembers what it was
- [x] Rows and columns that come, go and move; moved text as Word has it can be accepted and rejected
- [~] Not recorded, as in Word: merging and splitting cells, text into a table and back, styles, lists, headers, comments, bookmarks. Not recorded though Word does: a section break put before a paragraph. A bookmark whose text is deleted is left with nothing in it when that is accepted, and so is a content control around paragraphs
- [-] What one moves is not marked as moved, but as deleted and new: Word does so too when it is not dragged
- [x] Accept and reject one, those selected, those of one author, all; next and previous
- [x] Accepting or rejecting everything at once takes time by the length of the document only: a third of a second for 8,000 changes

## Clipboard

- [x] A copy is a small document with the styles, lists, pictures and comments that it needs, as JSON of our own
- [x] Paste: keep the look, use the styles here, merge, text only; ids, bookmarks' names, lists and styles remapped
- [x] Cells into cells, with rows and columns added
- [x] In: our own, HTML (`word/html`), RTF, plain text (`fromClipboard`, then `paste`)
- [~] HTML of Word, Google Docs and spreadsheets: tried with pages made like theirs, not yet with what they really put on a clipboard
- [x] Out: our own, HTML, RTF, plain text, cells with tabs between them (`clipboardWriter`)
- [ ] Pictures that HTML only links to, as Word's does to files of its own
- [ ] Rows pasted as new rows between others

## Typing help (`input-rules.ts`, optional)

- [x] Bullets and numbers from `* `, `- `, `1.`, `a)`; dashes, ellipses, arrows, ©, fractions, ordinals, quotes of the language, links, lines from `---`
- [ ] Capital letters at the start of sentences, and lists of common mistakes

## Working together

- [x] What a document has to be, `validate`, and `repair`, which everybody derives alike
- [x] Undo of any command restores what was there
- [x] What readers give as `list: null` (no list though the style has one) is `NO_LIST` once a document is repaired, for a change of null could not be undone
- [x] Pairs of markers in two texts, such as a bookmark around several cells: one half goes with the other (`whole.ts`)
- [~] Undo leaves the files that were put in, for others may use them by then

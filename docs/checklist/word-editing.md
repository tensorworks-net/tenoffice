# Editing Word documents (`core/text/edit`, `word/edit`)

What Word's own commands do, by its ribbon and its keyboard, as functions that give operations ("Editing" in architecture.md).
`word/edit/word.fuzz.test.ts` tries all of them at random on small documents, alone, tracked, and by two people at once;
`test/word-editing.corpus.ts` on the documents of the corpus. `test/input.browser.ts` types, composes, copies and pastes in Chromium,
Firefox and WebKit.

## Text (`core/text/edit`, all applications)

- [x] Typing: new text looks like the letter before it, at the start of a paragraph like the one after it, in an empty one like its mark; links do not go on past their ends
- [x] Formatting chosen at a caret, for what is typed next (`selection.pending`)
- [x] Enter: divides, the style that follows at the end, an empty list item leaves the list, an empty paragraph after a heading
- [x] Backspace and Delete by letter (grapheme cluster), word, paragraph, to the end of the text; joining paragraphs, across tables and objects
- [x] Pairs of markers (fields, bookmarks, comments, controls) are never torn apart; pairs with nothing left in them go, but for bookmarks and controls
- [x] Moving and selecting by letter, word, paragraph, text; word, paragraph and everything selected
- [x] Formatting on and off with mixed selections, what is in force over a selection and what is mixed; clearing it; upper, lower, title, sentence and toggled case
- [x] Find and replace: case, whole words, regular expressions with groups, by formatting, across runs, in all texts of a document or one of them
- [x] Pieces of other texts put in, taken out, moved within a text
- [x] Format painter: a look is copied from letters or a paragraph and given to others; text with the same look is found
- [x] Words and letters counted, Chinese and Japanese by the character
- [-] Moving up and down by lines, to the end of a line: a matter of the layout (`word/layout`, `positions`)

## Paragraphs, styles, lists

- [x] Paragraph formatting, indenting by steps, larger and smaller text in Word's steps
- [x] Styles: apply (paragraph, character, table, linked ones), create from the selection, change, update from the selection, remove
- [x] Lists: bullets, numbers, outlines on and off, going on with the list next to it, levels in and out, start again, continue, change of a level's format
- [ ] Indenting a whole list by dragging its first item: `indentList` with the whole list selected does the same
- [-] Lists of checkboxes: Word has none; `insertControl` makes checkboxes
- [x] Drop caps, in the text and in the margin
- [x] Tabs: Tab and Shift+Tab indent items and paragraphs, go from cell to cell, add a row at the end
- [x] Paragraphs and rows moved up and down past their neighbors
- [x] The outline: headings with the chapters they begin, chapters moved whole, headings with all under them up or down a level
- [x] Sorting paragraphs and rows, by several columns, as text, numbers or dates

## Tables

- [x] Insert, delete, take apart at a row, text to table and back
- [x] Cells selected as rectangles, with all of every merged cell; rows, columns, the whole table
- [x] Rows and columns: insert, delete, move, also where cells are merged across them
- [x] Merge, split, take apart
- [x] Widths by column and by edge, even columns and rows, fit to content, window or fixed
- [x] Borders by side, shading, alignment, margins and all other properties of tables, rows and cells
- [x] Single cells deleted or inserted, and the others shifted. Nothing happens where that would tear a merged cell apart. Not tracked, as in Word
- [x] Two tables joined, copied rows put in as rows
- [x] Formulas, `=SUM(ABOVE)` by itself where there are numbers above

## Sections and pages

- [x] Section breaks of every kind, in and out; page, column and line breaks
- [x] Size, margins, orientation, columns, page numbers, line numbers, borders for a section, from here on, or everywhere
- [x] Headers and footers: made, linked to the section before, removed; first, odd and even pages. A section that goes leaves its headers to the one that takes its text
- [x] Watermarks of text and pictures, in all headers
- [x] Page color
- [x] A cover page put in, exchanged and removed: a simple one of ours with title, subject and author, or any other blocks
- [-] Word's galleries of cover pages, headers and quick parts: templates of its own; `paste` puts in any document

## Objects

- [x] Pictures, shapes, text boxes, charts: insert, in the line or floating, wrapping, position, moving the anchor, delete, in front and behind. Size, rotation and all else by `core/drawing/edit` through `inText`
- [x] Links: on a selection, new, changed, removed, also those that are fields
- [x] Bookmarks
- [x] Footnotes and endnotes: insert (in the text itself only), marks of their own, from the number to the note and back, next, convert, how they are numbered
- [x] Comments: on a selection, a word, cells; answers, resolving, deleting with their markers, next
- [x] Fields: insert, what they say worked out by `word/fields`, bring up to date, lock, make text of them; page numbers, captions, cross references, tables of contents
- [x] Indexes, tables of figures and of authorities, and the entries for them: one, or each paragraph's first of the same words
- [x] Merge fields, for `mailMerge` of `word` to fill
- [x] Content controls: insert around text or paragraphs, checkboxes, lists, dates, remove. The fields of old forms
- [x] Equations inserted and replaced as OMML. Editing within them is `core/math/edit`, and what it tracks is accepted and rejected here
- [x] Document properties, settings
- [x] Statistics: words, letters with and without spaces, paragraphs, tables, objects, of all or of the selection, with or without notes and text boxes

## Tracked changes

- [x] With tracking on, what is deleted stays and is marked, what is new is signed; one's own new text is just deleted
- [x] Formatting of text, paragraphs, tables, rows, cells and sections remembers what it was
- [x] Rows and columns that come, go and move; moved text as Word has it can be accepted and rejected
- [~] Not recorded, as in Word: merging and splitting cells, text into a table and back, styles, lists, headers, comments, bookmarks. Not recorded though Word does: a section break put before a paragraph
- [x] A bookmark or a control around paragraphs goes when the deletion of all that is in it is accepted
- [-] What one moves is not marked as moved, but as deleted and new: Word does so too when it is not dragged
- [x] Accept and reject one, those selected, those of one author, all; next and previous
- [x] Accepting or rejecting everything at once takes time by the length of the document only: a third of a second for 8,000 changes

## Comparing (`word/edit/compare`)

- [x] Two documents as one with tracked changes: rejecting all gives the first, accepting all the second. `compare.fuzz.test.ts` holds it to that, `test/word-compare.corpus.ts` with documents of the corpus
- [x] Text by words, then by letters where a word differs only in part; paragraphs, tables by rows and cells, sections with their headers, notes, text boxes, pictures, fields
- [x] Formatting of text, paragraphs, tables and sections, or without it (`formatting: false`)
- [x] Documents of thousands of paragraphs in seconds, also where nothing is alike
- [~] What cannot be tracked is as in the second document: styles, settings, theme, controls around paragraphs and unknown XML between them, the widths of columns. Bookmarks are those of both. Where one of these needs a paragraph to stand in, an empty one stays with it when the changes are rejected
- [~] A comment that begins in a new paragraph right before a table keeps that paragraph, empty, when the changes are rejected: it has nowhere else to begin
- [~] Where a table goes and another comes right after it there is a paragraph between them, which goes either way
- [-] Moved paragraphs are deleted in one place and new in the other, as Word can do as well

## Input (`core/text/edit/input`, all applications)

- [x] What a keyboard does to a hidden field with the letters around the caret is done to the document: it takes letters, corrections, whole words, and input methods without knowing any of them
- [x] Composition (Japanese, dead keys) stays in the field until it is done, and is one step to undo
- [x] Enter, deleting by word or line, bold and so on, undo, cut as what they are (`inputOf`, `doInput`)
- [x] Drag and drop of the selection, moving or copying (`drop`)
- [x] Drawings by the same pointer as on slides (`word/input`): drawn from corner to corner, point by point or by hand, pen, highlighter and eraser, the points of a shape, the crop of a
  picture, the parts and titles of a chart, and equations written in. `test/word-input.browser.ts` does it in Chromium, Firefox and WebKit
- [x] What is typed while a paste is read or something is loaded comes after it (`order.ts`)
- [x] Tabs in a text of several lines: Chromium types beside a `<span>` that has one and not into it, so the lines of the field are none
- [~] Keyboards of phones: tested as the events that Android's send, not on a phone
- [-] The EditContext API: only Chromium has it, and the field does the same everywhere
- [x] The field is what a screen reader hears of typing and moving: the paragraphs around the caret in the lines of the page (`Field.lines`), with a name (`label`). More in `access.md`

## Clipboard

- [x] A copy is a small document with the styles, lists, pictures and comments that it needs, as JSON of our own
- [x] Paste: keep the look, use the styles here, merge, text only; ids, bookmarks' names, lists and styles remapped
- [x] Cells into cells, with rows and columns added
- [x] In: our own, HTML (`word/html`), RTF, plain text (`fromClipboard`, then `paste`)
- [x] What Word, Word Online, Excel, Excel Online, Google Docs and Sheets, PowerPoint and OneNote really put on a clipboard: tried with 219 pieces of it that the tests of CKEditor and RoosterJS have.
  HTML of Word comes out as the document that it was copied from, and all of them were looked at beside what a browser shows
- [x] From Word the RTF is taken if there is one, for it has the pictures. Its HTML only names files of its own
- [x] Cells from spreadsheets and pages stay close, whatever room paragraphs have here, as Word does
- [x] Whether the end of the last paragraph was copied, so that words join the text and paragraphs do not
- [x] Out: our own, HTML, RTF, plain text, cells with tabs between them (`clipboardWriter`)
- [~] Pictures that HTML links to: their address is kept, whoever may fetch them does. Those of Word without RTF (Safari) are lost

## Typing help (`input-rules.ts`, optional; what is about letters in `core/text/edit/rules.ts`, for all applications)

- [x] Bullets and numbers from `* `, `- `, `1.`, `a)`; dashes, ellipses, arrows, ©, fractions, ordinals, quotes of the language, links, lines from `---`
- [x] For those who want them (`CAPITALS`, `replacing`): capitals at the start of sentences but not after abbreviations, one capital instead of two, words in place of others
- [ ] Lists of common mistakes: an application brings those of its languages

## Working together

- [x] What a document has to be, `validate`, and `repair`, which everybody derives alike. Tables stand between paragraphs: in what is part of a line, the words of a phonetic guide or the code of a field, no command puts one
- [x] Text that combined edits have left without a mark, before a table or at the end of a body or a cell: a command there does what it does on the same text with that mark, tracked or not (fuzz tests in `core/text/edit` and `word/edit` compare the two)
- [x] Undo of any command restores what was there
- [x] What a stranger sends is refused if it could not be laid out or written (`fits.ts`, asked by `editDocument`), what our own commands do never. `fits.fuzz.test.ts` and `test/word-strangers.corpus.ts` damage documents at random, `test/word-risky.corpus.ts` puts in what is likely to go wrong, and then all of them lay out, paint, repair, write and read; `word.fuzz.test.ts` and `test/word-editing.corpus.ts` do the honest part
- [x] What readers give as `list: null` (no list though the style has one) is `NO_LIST` once a document is repaired, for a change of null could not be undone
- [x] Pairs of markers in two texts, such as a bookmark around several cells: one half goes with the other (`whole.ts`)
- [~] Undo leaves the files that were put in, for others may use them by then

## Word's ribbon and Writer's menus, command by command

What a button would call. Where nothing is said of it, a function is in `word/edit`; T, O, F, P, D and C are its entry points `tables`, `objects`, `fields`,
`pages`, `document` and `compare`. Left out are commands that show something and change nothing (zoom, rulers, gridlines, windows, reading aloud, macros).

| Home | |
|---|---|
| Paste, paste special, keep the look, merge, text only | `fromClipboard`, `paste` with its mode |
| Cut, copy, drag and drop | `cut`, `copy`, `clipboardWriter`, `drop` |
| Format painter | `copyLook`, `applyLook` |
| Font, size, color, highlight, spacing, all of the Font dialog | `formatText`, `resizeText` for larger and smaller |
| Bold, italic, underline, strikethrough, super- and subscript, small and all capitals, hidden | `toggleText` |
| Upper and lower case, clear formatting | `changeCase`, `clearFormatting` |
| Bullets, numbers, multilevel lists, their formats, start again, continue, set value | `toggleList`, `modifyListLevel`, `restartList`, `continueList`, `setListLevel` |
| Alignment, indents, line spacing, shading, borders, tabs, all of the Paragraph dialog | `formatParagraphs`, `indentParagraphs`, `indentList` |
| Sort | `sort` (T) |
| Styles: apply, new, change, update to match, delete; what is in force | `applyStyle`, `createStyle`, `modifyStyle`, `updateStyle`, `removeStyle`, `stylesOf`, `formattingOf` |
| Find, go to, replace, select text with similar formatting | `find`, `findNext`, `replace`, `similarText` with `formatRanges` |
| Move a paragraph up or down (Alt+Shift+arrows) | `moveParagraphs` (D) |

| Insert | |
|---|---|
| Cover page, blank page, page break | `setCoverPage` with `coverPage` or any blocks (P), `insertPageBreak` (twice for a blank page) |
| Table, text to table | `insertTable`, `textToTable` (T) |
| Pictures, shapes, icons, text boxes, WordArt, charts, SmartArt | `insertPicture`, `insertShape`, `insertTextBox`, `insertDrawing` (O) |
| Link, bookmark, cross-reference | `setLink`, `addBookmark`, `insertReference`, `insertReferenceTo` (F) |
| Comment | `addComment` |
| Header, footer, page number | `openHeader`, `linkHeader`, `removeHeader` (P), `insertPageNumber` (F) |
| Field, date and time, document property, formula; its code, lock, make text of it | `insertField`, `insertFormula`, `setInstruction`, `lockFields`, `unlinkFields` (F) |
| Drop cap, equation, symbol | `setDropCap`, `insertEquation`, `setEquation` (O), `typeText` |
| Text from file, all of another document | `paste`, `joinDocuments` (D) |
| Content controls, form fields (Developer) | `insertControl`, `setControl`, `toggleCheckbox`, `chooseItem`, `setControlDate`, `removeControl`, `setFormField` (O) |

| Design, Layout | |
|---|---|
| Watermark, page color, page borders | `setWatermark` (P), `setPageColor` (D), `setSectionProps` (P) |
| Margins, orientation, size, line numbers, vertical alignment | `setSectionProps`, `setOrientation` (P) |
| Columns, for a selection as well; column break | `setColumns` (P), `insertColumnBreak` |
| Section breaks | `insertSectionBreak`, `removeSectionBreak` (P) |
| Hyphenation | `setSettings` (D) |
| Position, wrapping, forward and backward, align, group, rotate | `setWrapping`, `setAnchor`, `moveDrawing`, `moveObject`, `reorder` (O), `core/drawing/edit` through `inText` |

| References, Mailings | |
|---|---|
| Table of contents, of figures, of authorities, index; update | `insertContents`, `insertFigures`, `insertAuthorities`, `insertIndex`, `refreshFields` (F) |
| Mark an entry, all entries, a citation | `markIndexEntry`, `markCitation` (F) |
| Footnote, endnote, next, show, their numbers, convert | `insertNote`, `nextNote`, `followNote`, `setNoteProps`, `convertNotes` |
| Caption | `insertCaption` (F) |
| Citations and bibliography | `insertFragment` with `citation` and `bibliography` of `word`, then `refreshFields` (F) |
| Merge field, rules (IF, NEXT), finish and merge | `insertMergeField`, `insertField` (F), `mailMerge` of `word` |

| Review | |
|---|---|
| Word count | `statisticsOf` (D) |
| Comments: new, reply, resolve, delete, next | `addComment`, `answerComment`, `resolveComment`, `deleteComments`, `nextComment` |
| Track changes; accept and reject, next and previous | `tracked`, `acceptRevisions`, `rejectRevisions`, `nextRevision` |
| Compare | `compareDocuments` (C) |
| Restrict editing | `setSettings` (D), `canEdit` |
| Language, no proofing | `formatText` with `language`, `noProof` |

| Tables | |
|---|---|
| Select cell, row, column, table | `selectCell`, `selectRows`, `selectColumns`, `selectTable` |
| Insert and delete rows, columns, cells, the table | `insertRows`, `insertColumns`, `insertCells`, `deleteRows`, `deleteColumns`, `deleteCells`, `deleteTable` (T) |
| Merge and split cells, split the table, join tables | `mergeCells`, `splitCell`, `unmergeCells`, `splitTable`, `joinTables` (T) |
| Paste rows as new rows | `pasteRows` (T) |
| Style and its options, shading, borders, margins, alignment, direction | `applyStyle`, `setTableProps`, `setRowProps`, `setCellProps`, `setBorders` (T) |
| Height, width, distribute, fit | `setColumnWidth`, `moveColumnEdge`, `distributeColumns`, `distributeRows`, `autoFit` (T) |
| Move rows and columns | `moveRows`, `moveColumns` (T) |
| Repeat header rows, sort, convert to text, formula | `setRowProps`, `sort`, `tableToText` (T), `insertFormula` (F) |

| Outline and navigation | |
|---|---|
| Headings to show, the chapter one is in | `outlineOf`, `chapterAt` (D) |
| Move a chapter, promote, demote, with what is under it | `moveChapter`, `shiftHeadings` (D); to delete or copy one, select it |

Not there:

- [ ] Themes, and other sets of styles: `setProps` on `theme` and `modifyStyle` do it, there is no list of sets to choose from
- [ ] Combining what several reviewers have done to copies of one document: `compareDocuments` with each in turn marks everything as one author's
- [ ] Repeating sections: another item put in
- [ ] Ranges that some people may edit in a protected document: kept and obeyed by `canEdit`, not made
- [ ] Removing what tells of a person (names in properties, comments, changes)
- [ ] The guide above East Asian text (ruby): shown and kept, not made by a command
- [ ] Combined characters, two lines in one: by `formatText` with `eastAsianLayout`, without a command of its own
- [-] Galleries of cover pages, headers, quick parts: Word's templates. What is in one is a document that can be pasted
- [-] Envelopes and labels: documents like others, of a certain page size; `mailMerge` fills them
- [-] Dictation, proofing, translation, macros, master documents

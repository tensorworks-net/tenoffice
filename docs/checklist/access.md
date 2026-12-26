# For those who do not see it, or have no pointer

Pages are drawn on a canvas, in which screen readers, the browser's search, its translation and its voice find nothing. `core/access` makes
of a page a tree of plain data and of that elements above the canvas, unseen and in the places of what they stand for; `word/layout/access`,
`slides/layout/access` and `sheets/layout/access` make the trees. Nothing of it is loaded by who does not ask for it.

How we know: `test/access.browser.ts` opens documents of the corpus in Chromium (and with `--browser` in Firefox and WebKit), lets axe-core look
for faults, measures how far each piece of text is from its letters on the canvas, writes in every page and compares the elements with ones
made afresh, looks for a word with the browser's search, and takes the time. `test/access.corpus.ts` compares, without a browser, what is
told with what is drawn: no letter may be on a page and not in its tree, or the other way round. The rest is in the unit tests.

Of 30 documents of each application in Chromium, and four of each in Firefox and WebKit, axe-core finds no fault that is ours (what a
document lacks, such as headings in their order, is its authors' matter), all is where its letters are and is found, and what is written is
told. On 878 pages of 400 documents of Word and slides nothing is shown that is not told, or the other way round. What it costs, in
milliseconds, for half of the pages and for 95 % of them, on a server with other work:

| | Tree | Elements | After a letter |
| --- | --- | --- | --- |
| Word | 5, at first | 2, 7 | 1.4, 5 |
| Slides | 5, at first | 1, 3 | 1.6, 5 |
| Sheets, a window of some 600 cells | 8, at first | 10, 21 | 6, 18 |

"At first" is before the browser has compiled the code. Then a page of Word takes 4 to 7 for both together. The code is 30 to
40 KB compressed on top of what an application loads to show and edit; it can come after the page is painted.

`[x]` done · `[~]` partly · `[ ]` missing · `[-]` not planned

## What is told

| | |
| --- | --- |
| Pages, slides and sheets with their numbers and names, the language of each and of what is in another | [x] |
| Headings with their levels | [x] of slides the title, as the first level; a subtitle is a paragraph |
| Paragraphs as one text, whatever lines, fonts and pages they go over; soft hyphens and the joining of words over lines | [x] |
| Lists in lists, with numbers or without; whether one goes on from the page before | [x] what is numbered by hand is text. Slides have no lists over pages |
| Tables: rows, columns, spans, heads, names, tables in cells | [x] heads are those that the document says, or that its style shows as such |
| Links, places to jump to | [x] only to addresses that a link may lead to; see `safeLink` |
| Pictures, shapes and WordArt with their description or title; decorative ones not at all | [x] without a description it says what it is: "Picture", "Arrow" |
| Charts, from their data: kind, title, series and from where to where they go; diagrams with their texts | [x] the texts of a diagram are in it, not each in its place |
| Equations as spoken text | [x] by `core/math` |
| Footnotes and endnotes, linked with their numbers | [x] on the page where they begin |
| Comments with who has written them, on what, and their answers; whether they are settled | [x] `comments: false` where the application shows them itself |
| Tracked changes: inserted, deleted, moved, and by whom | [x] formatting that was changed is not told |
| Form fields in Word: name, state, choices, whether they are required or locked | [x] |
| Controls in the forms of OpenDocument texts | [~] what is written on them, but not of which kind they are |
| Headers and footers, slides' notes, date, footer and number | [x] |
| What is drawn on layouts and masters | [-] as decoration, which is how PowerPoint sees it |
| Slides in the order in which PowerPoint reads them, that of the drawings | [x] |
| Sheets: a grid of what is in the window, with the headings of rows and columns, in panes that are frozen too | [x] how large the whole is is said |
| Cells as they are shown, with formula, comment, link, error, merged cells, choices, boxes to tick, filters, whether they are locked | [x] |
| Names of tables' columns as heads of theirs, sparklines, form controls, slicers, pivot tables' buttons | [x] |
| Icons, bars and colors of conditional formats | [~] icons are told; of bars and colors only the number that they stand for |
| A drop cap | [~] told, as a paragraph of its own before the one it begins |
| Text in capitals that the document only shows as such | [~] as it is shown, by which some voices spell it |

## In the browser

| | |
| --- | --- |
| Every piece of text above its letters, for magnifiers, fingers and the marks of the search | [x] within a tenth of a point for nearly all, in Chromium, Firefox and WebKit |
| The browser's own search | [x] also what is out of sight. For that the elements have no `content-visibility`, with which Firefox passes over them |
| Only what has changed is touched | [x] a letter: the pieces of its line, and the places of what it moves |
| One focus: the field that takes the keys (`core/text/edit/input`), which has the text around the caret, line by line as on the page | [x] so typing, moving and selecting are told by the browser |
| Into and out of tables, headings, lists, links, notes: `contextChange` with the `Announcer` | [x] |
| The active cell and the selected drawing: `AccessLayer.follow` | [x] with `aria-activedescendant` |
| Clicks of a screen reader: links, boxes, the caret into a paragraph | [x] `activate` |
| Braille | [~] what the field has, so the text around the caret; not tried with a device |
| Words in other languages than English | [x] `AccessWords`, to be given by the application |
| Colors that a user forces, zoom, printing | [x] the elements stay unseen, and are not printed |
| Tried with NVDA, JAWS, VoiceOver, Orca | [ ] only the browser's own tree has been looked at |
| Tags of our PDFs | [~] of the same names (`core/paint/tags.ts`) and roles; Word and slides can give their tree along (`Page.access`), sheets that are printed are tagged by `sheets/layout/print` |

## With the keyboard only

What a pointer does, and the function that does it without one. `core/text/edit/input` tells what a key means; `press` of an application is where
to call these.

| With a pointer | Without |
| --- | --- |
| **Drawings**: choosing one, or one in a group | `nextDrawing` (Tab), `enterGroup` (Enter or F2), `leaveGroup` (Escape). In Word among `drawingPaths`, or at the caret `selectedDrawing` |
| moving, sizing, turning | `pressDrawings`: arrows, with Ctrl by a point, with Shift the size; `turnDrawings`: Alt and arrows. In Word `nudgeDrawing` moves what floats, on a sheet all go through `editDrawings` |
| the yellow handles | `stepHandle` |
| the points of a freeform | `nextPoint`, `stepPoint`; adding and taking away: `editPoints` |
| the ends of a connector | `stepEnd`, and from shape to shape and site to site: `glueNext` |
| cropping | `crop(handle, by)` |
| drawing a new one where it shall be | `insertShape`, `insertTextBox`, `insertConnector` with a frame of the application's choice |
| drawing by hand, with a pen | `[-]` a freeform of given points is `insert` |
| **Charts**: choosing a part | `nextPart`: up and down from kind to kind, left and right through all |
| moving and sizing a title, legend, plot area, label | `stepPart` |
| **Tables**: widths and heights | Word: `setColumnWidth`, `resizeColumn`, `setRowProps`; slides: `resizeColumn`, `resizeRow`, `setColumnWidth`, `setRowHeight` |
| choosing rows, columns, all | Word: `selectCell`, `selectRows`, `selectColumns`, `selectTable` |
| moving rows and columns | `moveRows`, `moveColumns` |
| **Text**: dragging it elsewhere | cut and paste, `moveParagraphs` |
| tabs, indents, margins on a ruler | `formatParagraphs`, `indentParagraphs`, `setSectionProps` |
| ticking a box, choosing from a list | `toggleCheckbox`, `chooseItem` |
| into headers, and text in shapes | `openHeader`, `enterShape`, `leaveShape` |
| **Sheets**: a second range, whole rows and columns | `moveTo` with `adds` (Shift and F8), `selectLines` (Shift or Ctrl and space) |
| the handle that fills | `fill`, `fillTo`, `fillSeries` |
| taking cells elsewhere | cut and paste, `moveCells`, `moveLines` |
| widths, heights, hiding | `setSize`, `autofit`, `hideLines`, `showLines` |
| the arrow of a filter, and of a list | `filterChoices` and `filterColumn` of `filterAt`; `Validation` of the cell |
| boxes in cells, groups of rows | `toggleBoxes`, `foldHere`, `showLevels` |
| frozen panes, page breaks | `freezePanes`, `togglePageBreak` |
| form controls on a sheet | `setControl` with the `press` of the hit |
| slicers and timelines | `setSlicer`. `[ ]` A timeline is told as what is chosen, not as a group with its periods as buttons (`layout/access/drawings.ts`) |
| **Slides**: their order | `moveSlides` |

The inputs give these keys to the commands on drawings by themselves: a selection is of text or cells, or of drawings (`isDrawn`). Ctrl+Alt+5 leads from
the text or the cells to the drawings, as in Office, Escape back, and Enter, F2 or typing into the text of a shape, on a sheet too.
What takes a mode of its own (points, cropping, parts of a chart) is up to the application.

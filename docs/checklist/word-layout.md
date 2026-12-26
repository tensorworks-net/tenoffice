# Laying out Word documents (`word/layout`)

ECMA-376 part 1 §17, as Word does it according to [MS-OI29500], and where those say nothing, as Word's own page marks in the corpus show
(`test/word-layout.corpus.ts`).

## Pages and sections (§17.6)

- [x] Page size, margins, exact (negative) margins, gutter at the left, at the right in right-to-left sections, at the top; mirrored margins
- [x] Section starts: next page, continuous, even page, odd page (with the blank page before it), next column
- [x] Several sections on a page, also with columns of their own. One on other paper always starts a page
- [x] Columns, even and of different widths, from the right in right-to-left sections, with a line between them
- [x] Columns of equal length before a continuous break. All of them begin below the space after the text above
- [x] Vertical alignment: top, center, bottom, justified. Only on pages that hold one section
- [x] Page numbers: start, format, going on from section to section
- [x] Page numbers with the chapter in them (`chapStyle`): that of the heading the page begins with, or the last one before it
- [x] Headers and footers for the first page, even and other pages, from the section before if there are none; they push the text away when they grow. Where one is missing (a first page of its own without a header) it takes no room; LibreOffice keeps an empty line for it
- [x] Page borders, measured from the page or the text, on all, the first or all but the first page, before or behind the text
- [x] Page borders made of pictures (apples, hearts…), of motifs of our own (`core/drawing/border-art`), for Word's are Microsoft's and not in the file
- [x] Page color and other backgrounds. Word itself shows them on the screen and prints them only if told to
- [x] Line numbers: every so many, start, distance, anew by page or section or never, suppressed by paragraph
- [x] Document grid (`docGrid`): the height of lines; room added to every character (`linesAndChars`), and characters of East Asia in the middle of units as wide as the text in Normal (`snapToChars`). In cells only the characters go by it. LibreOffice makes its units another way
- [~] Sections whose text runs down or up the page (`textDirection` of a section), with headers and footers as ever. What floats in such text is turned with it, where Word places it by the page
- [-] Book fold, two pages on one sheet: a matter of printing

## Paragraphs (§17.3.1)

- [x] Space above and below: the larger of the two between paragraphs, both of them with `doNotUseHTMLParagraphAutoSpacing`; automatic (none between items of a list); in lines; contextual
- [x] Space above is dropped at the top of a page unless a break or the start of the document put the paragraph there. After a break it is less by the space below the text before the break
- [x] Keep with next (chains too, up to a page), keep lines together, widow and orphan control, page break before
- [x] Letters with a shadow, raised and engraved, as Word had them before it had effects: a hard shadow, and white letters for black ones
- [x] Page and column breaks within paragraphs; the empty rest after one stays on the page unless `splitPgBreakAndParaMark`. A line with nothing but a break needs no room
- [x] Words divided at the ends of lines (`autoHyphenation`), if the application says where they may be (`hyphenate`); the zone, the most lines in a row, no capitals
- [x] Room between letters of East Asia and Latin ones or digits, and punctuation that hangs in the margin, unless the paragraph wants none
- [x] Documents from OpenDocument have Writer's lines: they may also end after ? ! | … and }, after a slash only if there is no other place, not before a digit after a hyphen ("COVID-19"); no room beside Hangul; and lines in fonts of East Asia are not higher than the font says, unless the file was a docx once (`MsWordCompGridMetrics`). Of 135 texts set by LibreOffice 132 end their line in the same place; with Word's rules 90 do. Beside LibreOffice's pages of 190 files, most of them without any of this, three became more alike and none less
- [~] Indents given in characters go by the size of the paragraph's style. Of about 70 paragraphs that also give the points Word made of it, 30 agree with that and 28 with the next best rule, so this may be wrong for some
- [~] Full-width punctuation gives up some of its empty half when a letter more fits into the line for it (`characterSpacingControl`), unless the document's own East Asian language is not one (seen in one file). No document says how Word decides this; the rule was found by comparing with the 42 lines in 8 files that Word marked, of which 26 begin right, 13 without it. Those that are wrong have many digits or Latin letters
- [x] Superscript makes no line higher: three text boxes Word had fitted to their text (all in one document) have exactly the height without it. Subscript does; nothing says whether that is right
- [x] Heights of plain lines are not rounded: text boxes of two to six lines show that Word only rounds their sum
- [x] Heights of lines with a multiple (1.08, 1.15) are not rounded either. In the metafiles that Word saves as thumbnails, where every line stands where Word has put it, whole pages of such lines agree with ours. Rounding to the nearest twip fits these equally well, so which of the two Word does is not known; rounding down is ruled out
- [x] A space beside a letter of East Asia is half as wide as such a letter, if the document wants it (`balanceSingleByteDoubleByteWidth`); two spaces between Latin words stay as they are. Both seen in Word's thumbnails, each in one file
- [x] Boxes that can be ticked in forms
- [~] The word that hyphenation would divide at the bottom of a page: with `useWord2013TrackBottomHyphenation` its whole line goes to the next page, as Word 2013 has it. Word 2016 takes only the word there, which is not done
- [-] `usePrinterMetrics`: widths and heights would be those of a printer that is not known (in the one file seen, 12.0 instead of 11.5 for a line of Arial 10)
- [x] Borders and shading, joined for equal neighbors, with a line between, the bar
- [x] Frames and drop caps, in the text and in the margin, with text around them
- [x] Hidden text and hidden paragraph marks
- [x] A break that clears what floats (`w:br w:clear`), on the left, the right or both sides

## Tables (§17.4)

- [x] Column widths: fixed; from the saved grid; fitted to the content when words would be broken; percent; what cells ask for
- [x] Spans, vertical merges (also across pages), columns left out before and after a row
- [x] Row heights: at least (the border above comes on top, as Word does it), exact (what does not fit is cut off); hidden rows. Below compatibility mode 15 the margins above and below come on top too, for exact heights the one below; so in eight files with Word's thumbnails
- [x] Lines thinner than half a point take no height (not in documents from OpenDocument)
- [x] The space below the last paragraph of a cell has to go in too where a row is broken
- [x] Cell margins, cell spacing, vertical alignment, shading, conditional formats
- [x] Which border wins between two cells, by the corrected rules of [MS-OI29500] 2.1.169; diagonal borders as plain lines
- [x] Header rows on every page, together at least where they begin; rows that break across pages, and that may not. Widow control in cells from Word 2013 on
- [x] Tables in cells, alignment, indents, right-to-left tables
- [x] Below compatibility mode 15 tables stand out by the margins of their cells on both sides, and percentages are of that width (so in 114 of 117 grids that Word saved); tables in cells do not. LibreOffice leaves some of them (Aspose's Tables.docx) where newer ones are
- [x] Tables that float, in headers too, with their footnotes, and across pages: the next part is at the top of the page, unless `doNotBreakWrappedTables`. In mode 15 their borders stand within their place, below that half of the outer ones reaches out of it
- [x] Header rows of tables that float are repeated, as Word does it today. It did not up to 2016: two files saved by it break accordingly, three by newer ones the other way
- [x] Text beside the first part of such a table if the document wants it (`allowTextAfterFloatingTableBreak`), else beside the last part
- [x] Text that runs down and up in cells; letters of East Asia stay upright in `tbRl`, and in the cells of a section that runs down
- [x] Breaks of pages and columns in cells are nothing, not even the end of a line, as in LibreOffice. Of 81 files with such breaks three depend on it, and all three come closer to Word's pages so
- [-] Pages of a table side by side: Word has none

## What floats (§20.4)

- [x] Anchors relative to page, margin, column, character, paragraph, line and the four margins (inside and outside too), by offset, alignment and percent
- [x] Text around: square, tight and through (by the polygon), above and below, none; on both sides, one, or the larger
- [x] Behind and before the text, by z-order; in headers (the body goes around them), in cells, in notes
- [x] Objects that must not overlap move down
- [x] Gaps beside objects that are too narrow for text: under 54 points here, and under 30 below compatibility mode 15. Word's own limit is between 48 and 58, and under 34 in the older documents (one file shows it). Writer uses all gaps, even of 6 points, and so do documents from OpenDocument. Empty paragraphs go into narrower ones. A word or picture wider than the gap goes below the object
- [x] Text keeps out of the line, shadow and glow of an object too, and its outline turns with it: in eight files the lines end as in Word's own pictures of them, but for one beside a turned shape with a glow
- [x] A cell reaches as far down as what floats in it, if text goes around that; the row goes to the next page if it does not fit
- [x] In cells page and margins are the cell's, also at its bottom and in its middle. Below compatibility mode 15 what is not to be laid out in its cell (`layoutInCell`) is placed on the page
- [~] That goes for what no text goes around: the rest stays in the cell, whose lines go around it there
- [ ] Two things seen in one file each: Word moves an object that must not overlap to the side (tdf134114_allowOverlap.docx), and draws the thick line of a VML box with its size in percent inside of it (TechnologyFax_TP10067041.dotx)
- [x] Horizontal rules (`o:hr`): width in percent of the column, alignment
- [x] Something found late moves text above it on the page; an anchor that is pushed to the next page takes its object along
- [x] `through`: text goes into the holes of the polygon too
- [x] Shapes, groups, charts, pictures and text effects are drawn by `core/drawing/paint`: see drawing.md. After an edit they are the same items of the scene, also further down the page, as long as they, their size and the text in them are the same
- [x] Text in shapes, turned, aligned, growing the shape; linked text boxes. The margins are measured from the inside of the outline, also of one that is invisible but has a width: seen in the heights of about 30 boxes, and taken to be the same at the sides
- [x] What does not fit into a shape is cut off above and below its margins, but not at the sides of them, and text in the middle or at the bottom never begins above the top, as the
  clips and places in Word's own EMF thumbnails say
- [x] Letters filled with gradients and pictures, with dashed outlines, shadows, glow and reflections (`w14`), as in shapes; the 3D of a text box as a whole
- [-] The 3D of single runs (`w14:scene3d`, `w14:props3d`): kept, not drawn. Bodies of letters are made for a whole text (see drawing.md), not in the middle of a line

## Notes (§17.11)

- [x] Footnotes on the page of their reference, at its bottom or beneath the text, in columns, in tables; long ones go on on the next page. The space below the last takes no room
- [x] Endnotes at the end of the document or of each section
- [x] Numbers by document, section and page, in any format, from any start, and marks of one's own
- [x] The line above notes, and a document's own text in place of it
- [x] The notice that notes go on on the next page (`continuationNotice`)

## Fields

- [x] PAGE, NUMPAGES, SECTION, SECTIONPAGES with their formats; pages that say how many there are are made again when that is known
- [x] STYLEREF in headers and footers: the first or last on the page, or the one before; its text or its number
- [x] LISTNUM, AUTONUM, AUTONUMLGL, AUTONUMOUT, for which files hold no result
- [~] All others show the result they were saved with, PAGEREF and tables of contents too, as in Word until they are updated
- [x] Links in tables of contents, and what REF and PAGEREF say, do not look like links, though their style says so (`resolve/links.ts`)
- [x] Where text leads, of links and of HYPERLINK fields, goes along to the scene, for PDFs and for those who have the page read to them
- [x] Field codes instead of results, as an option

## Views

- [x] Tracked changes: all marked (colors by author, underlined, struck, moved in green, bars beside the lines, also those in tables), marked only by bars, as accepted, as before
- [x] Rows of tables that were inserted or deleted: colored, or left out of the view they do not belong to. [~] Single cells are only colored
- [x] What comments are on, as ranges and rectangles. The balloons are the application's
- [x] Equations, set by `core/math` (`math.md`): in lines, displayed, broken over lines and pages, with their tracked changes. Without it, their letters
- [x] Ruby

- [x] Without pages, as Word's web layout (`pageless`): one column as wide as the window, no headers; notes, footnotes first, at the end. Pictures, shapes, frames and tables are no wider than the room, indents take a third of it at most, and exact row heights are only the least. It comes in stretches of about 1000 points, to be put below each other, that end between blocks or rows, and where a page would begin: what floats at the foot of a page stays above the text of the next. Carets, selections and hits are the same functions
- [x] In it text goes around what floats before it, too, for the text there is another than on the page; one that would cover the line it is anchored in goes below that. Not so what is behind the text, an outline without filling, and paragraphs with nothing in them
- [x] What one paragraph places on its page, as on a cover, keeps its distances there; a single thing goes where its paragraph is
- [x] Frames placed on the page follow each other in it as text: files converted from PDF have every paragraph in one
- [x] In a window narrower than its page what floats goes below what is there already if there is no room beside it. What lay over each other on the page, such as a caption on a picture, stays together
- [~] In it a word or an equation that is wider than a cell can be still reaches over it (2 of 591 files), and a page further up or down (`movePage`) is a stretch, not a window: how high that is only the application knows

## For the editor

- [x] Pages one at a time; the first is there without the others. The rest in pieces while the application does other things (`advance`): large tables are measured row by row, before the page they are on
- [x] In long tables, too: a key in a table of 5000 rows takes 6 ms with drawing the page, as in text (2.4 of them for the layout), also where columns fit their contents. The first look at such a table comes in pieces of at most 45 ms (measured on a busy server)
- [x] After an edit only the pages it changes are laid out: about 2 ms a keystroke in 400 pages, without what measuring fonts takes (`test/word-layout.speed.ts`)
- [x] Points to positions and back in the body, cells, headers, notes, frames and shapes, also where text is turned
- [x] Selection rectangles, up and down by lines and pages, start and end of a line
- [x] Drawings, column and row edges of tables under the pointer
- [x] Up and down through linked text boxes; into a shape (`enterShape`) and out of it (`leaveShape`), to before or after its anchor

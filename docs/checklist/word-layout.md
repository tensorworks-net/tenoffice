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
- [x] Even and odd section starts round the first number up to the required side. A document that begins
  on an even page has no leading blank. When numbering restarts, Word inserts a blank to keep the right side
  only for mirrored margins or different even and odd headers. Checked against 84 generated Word 2021 PDFs.
- [x] With `chapStyle`, headers use the first matching numbered heading on the page, falling back to the preceding one.
  Fields and bookmarks in the body take the chapter at their own position. Only the heading style's list counts.
  Checked against Word's chapter cases C1 through C15, including an unnumbered heading and direct overrides.
- [x] Headers and footers for the first page, even and other pages, from the section before if there are none; they push the text away when they grow. Where one is missing (a first page of its own without a header) it takes no room; LibreOffice keeps an empty line for it
- [x] Page borders, measured from the page or the text, on all, the first or all but the first page, before or behind the text
- [x] Page borders made of pictures (apples, hearts…), of motifs of our own (`core/drawing/border-art`), for Word's are Microsoft's and not in the file
- [x] Page color and other backgrounds. Word itself shows them on the screen and prints them only if told to
- [x] Line numbers: every so many, start, distance, anew by page or section or never, suppressed by paragraph. Without a distance or with 0 they stand 18 pt from the text, or 9 pt where there are columns, and an empty paragraph that only ends a section has none (asked of Word 2021)
- [x] Word's document grid (`docGrid`) sets the height of lines, adds space to every character (`linesAndChars`) or centers East Asian letters in cells based on the Normal font size (`snapToChars`). In tables only the characters follow the grid.
- [x] Writer's page grids preserve cell width, snapping and space for phonetic guides. Square cells use the base line height. Word compatibility settings let Latin and complex scripts keep their natural advances. Checked against LibreOffice 26.8 with 12 grid variants and the [Writer regressions](../../test/interop/word-cjk.ts).
- [~] Sections whose text runs down or up the page (`textDirection` of a section), with headers and footers as ever. What floats in such text is turned with it, where Word places it by the page
- [-] Book fold, two pages on one sheet: a matter of printing

## Paragraphs (§17.3.1)

- [x] Space above and below: the larger of the two between paragraphs, both of them with `doNotUseHTMLParagraphAutoSpacing`; automatic (none between items of a list); in lines; contextual, also before and after a table
- [x] Automatic space vanishes at the edges of cells and at the top of pages, but up to mode 14 not after `pageBreakBefore`. With `doNotUseHTMLParagraphAutoSpacing` it is 5 points everywhere, in lists as well (0794-doc.doc). Word goes by the number beside it then, which we do not keep; it writes 5 itself
- [x] Space above is dropped at the top of a page, also after a break; it counts at the start of a section, less the space below the text before it, and until Word 2010 with `pageBreakBefore` (word-rules.docx P2a, P2b, and 104 documents asked in four modes)
- [x] `suppressTopSpacing` reduces the first line's exact or minimum height on a page, including a continued paragraph. A top border keeps the spacing even on continuation pages (`word-stops-top-spacing.docx` through `word-stops-top-spacing4.docx`).
- [x] A paragraph that begins with page or column breaks begins behind them: its number, first indent, space and border above are on the new page (asked with 220 documents). The line of a column break
  alone makes its section no higher until Word 2010. When a drawing is anchored before the break, the paragraph begins there and keeps its space there (`0527-doc.doc`, checked in Word 2021).
- [x] `pageBreakBefore` at the start of a continuous section retains space above, less the space of the preceding section mark (`word-probes.docx` U7a, U7c).
- [x] Large blanks and a final page break take the height of the paragraph mark (`word-probes.docx` U8a7).
- [x] Keep with next (chains too, up to a page), keep lines together, widow and orphan control, page break before. In cells no paragraph is kept with the next: rows are broken between such in 6 places of the marked files in mode 15 and 2 in older ones. Lines are kept together in them since Word 2013 only
- [x] Letters with a shadow, raised and engraved, as Word had them before it had effects: a hard shadow, and white letters for black ones
- [x] A page break alone takes no room. With its paragraph mark it needs a line, which can force a new page.
  Through Word 2010 compatibility mode, `splitPgBreakAndParaMark` sends that mark to the next page. A column break sends it to the next column.
- [x] Words divided at the ends of lines (`autoHyphenation`), if the application says where they may be (`hyphenate`); the zone, the most lines in a row, no capitals
- [x] Room between letters of East Asia and Latin ones or digits, and punctuation that hangs in the margin, unless the paragraph wants none
- [x] MS Mincho and MS Gothic punctuation takes either half a square or a whole one. A taller face for a
  presentation form increases only its own line. Hangul in Malgun Gothic takes a whole square.
- [x] Thai lines in Word use explicit breaks, including zero-width spaces. Where Tahoma has no Thai or
  Hebrew letters, their advances still follow the Windows font. The Thai lines in `word-unicode2` T1–T3
  and `word-stops-thai` TH1a end where they do in the Word PDF.
- [x] Documents from OpenDocument have Writer's lines: they may also end after ? ! | … and }, after a slash only if there is no other place, not before a digit after a hyphen ("COVID-19"); no room beside Hangul; and lines in fonts of East Asia are not higher than the font says, unless the file was a docx once (`MsWordCompGridMetrics`). Of 135 texts set by LibreOffice 132 end their line in the same place; with Word's rules 90 do. Beside LibreOffice's pages of 190 files, most of them without any of this, three became more alike and none less
- [~] Indents given in characters go by the size of the paragraph's style. Of about 70 paragraphs that also give the points Word made of it, 30 agree with that and 28 with the next best rule, so this may be wrong for some
- [~] Full-width punctuation gives up some of its empty half when a letter more fits into the line for it (`characterSpacingControl`), unless the document's own East Asian language is not one (seen in one file). No document says how Word decides this; the rule was found by comparing with the 42 lines in 8 files that Word marked, of which 26 begin right, 13 without it. Those that are wrong have many digits or Latin letters
- [x] Up to mode 14 text is compressed (`characterSpacingControl`) if the document's own font for East Asian text is made for that, whatever its language is, and in RTF that names no such font (`\stshfdbch`) unless it says `\jexpand`. No line ends after a hyphen or dash, but for optional ones, and spaces give way for a word that then fits as a whole, however the line is aligned: down to half of what the letters of their font are wide on average, or to a quarter of its size with `balanceSingleByteDoubleByteWidth`; in RTF that names no font and does not say `\dntblnsbdb` only those of monospaced fonts. Asked of Word 2021 in 140 documents with twelve fonts
- [x] Superscript makes no line higher: three text boxes Word had fitted to their text (all in one document) have exactly the height without it. Subscript does; nothing says whether that is right
- [x] Heights of plain lines are not rounded: text boxes of two to six lines show that Word only rounds their sum
- [x] Heights of lines with a multiple (1.08, 1.15) are not rounded either. In the metafiles that Word saves as thumbnails, where every line stands where Word has put it, whole pages of such lines agree with ours. Rounding to the nearest twip fits these equally well, so which of the two Word does is not known; rounding down is ruled out
- [x] Spaces beside another one, beside a letter of East Asia, a picture or the number of a note, where a line begins and after a tab are widened (`balanceSingleByteDoubleByteWidth`): to half of such a letter if the document's own font for East Asian text (`docDefaults`, `\stshfdbch`) is made for that, otherwise not at all; in RTF that names no such font to the average width of the letters in the font (`xAvgCharWidth`). Not a single one before a tab, nor one that does not break. Asked of Word 2021 in 30 documents, 349 lines: 343 end where Word's do.
- [x] All spaces of text in small capitals are as small as its small letters, also after capitals and digits (Word 2021, 54 lines of 54)
- [x] Boxes that can be ticked in forms
- [x] Word includes the separator space when centering or right-aligning list labels. The space uses Arial
  at the size of the number and remains even when the number is empty (`word-lists` LJ4 and `word-stops-lists` LI3a).
- [x] Calibri borrows distinct line heights for Japanese, Korean and Hindi numbers. Word uses Angsana New
  for Thai list labels and Tahoma in ordinary Calibri runs. Both page-number format probes paginate like Word.
- [x] Numbers of old lists (`w:legacy`, `\pn`, the levels and ANLD of .doc) stand in a room of their own, as wide as `legacyIndent`, the hanging indent, or the number with `legacySpace`,
  whichever is most, and are aligned in it; what follows the number and tab stops do not matter (asked with 684 lines, which all agree)
- [x] The indent of a hanging paragraph as a tab stop: before all regular ones; with `doNotUseIndentAsNumberingTabStop`, which old files have, after a number only if no regular one comes first; with `noTabHangInd` never (asked of Word 2021 with 11 indents)
- [x] Justified lines as in WordPerfect (`wpJustification`, up to mode 14): one more word comes in if the text is then no more than 3.75% too long (asked with 3 to 13 words in 4 fonts; 004142.doc)
- [~] The word that hyphenation would divide at the bottom of a page: with `useWord2013TrackBottomHyphenation` its whole line goes to the next page, as Word 2013 has it. Word 2016 takes only the word there, which is not done
- [-] `usePrinterMetrics`: widths and heights would be those of a printer that is not known (in the one file seen, 12.0 instead of 11.5 for a line of Arial 10)
- [x] Borders and shading, joined for equal neighbors, with a line between, the bar
- [x] Frames and drop caps, in the text and in the margin, with text around them
- [x] Hidden text and hidden paragraph marks
- [x] Page lookup uses the text offset within a split paragraph. A caret on the first page leaves later pages unformatted.
  Both sides of a wrapped line remain reachable, including middle pages of paragraphs joined by a hidden mark.
- [x] A legacy checkbox takes the font's line height at the field's size. Its square and cross
  have fixed insets and strokes, also in a fillable PDF. Checked in Word 2021 with 84 examples in
  four fonts and with `tdf165315.rtf`. The lower edge can differ by 0.8 points in Courier New.
- [x] A hidden row stays if the mark of a paragraph in it is not hidden, as in Word 2021
- [x] A break that clears what floats (`w:br w:clear`), on the left, the right or both sides

## Tables (§17.4)

- [x] Column widths: fixed; from the saved grid; fitted to the content when words would be broken; percent; what cells ask for
- [x] In an autofit table with an absolute width, a long word can push the table past the edge of the page. With automatic or percentage widths Word splits the word instead (`word-table-widths.docx` TW11 to TW15).
- [~] With `autofitToFirstFixedWidthCell` an earlier fitted cell keeps its share when a later span or gap cuts across it.
  This restores the three column widths on page 7 of `0330-doc.doc`. In other cases with competing preferred widths, Word still differs.
- [x] Spans, vertical merges (also across pages), columns left out before and after a row
- [x] Row heights: at least (the border above comes on top, as Word does it), exact (what does not fit is cut off); hidden rows. Below compatibility mode 15 the margins above and below come on top too, for exact heights the one below; so in eight files with Word's thumbnails
- [x] Lines thinner than half a point take no height (not in documents from OpenDocument)
- [x] When a row splits between paragraphs the space after the last one must fit on that page. Only the remainder of
  the gap goes above the next one. Measured in Word 2021 with six combinations of spacing in modes 11, 14 and 15.
- [x] Automatic spacing vanishes at the start and end of the cell. It still counts at a page break inside the cell
  (0412-docx.docx). Compared 1,090 line positions in 22 generated documents with Word 2021.
- [x] Cell margins, cell spacing, vertical alignment, shading, conditional formats
- [x] In spaced tables, columns grow without changing the gaps. In compatibility modes through 14 the
  outside gaps count toward the width for percentages and toward the horizontal position (0412-docx.docx).
  In right-to-left tables Word keeps physical left and right margins even when the file says start and end.
  Checked in Word 2021 against 792 cell positions within ¼ point and 198 saved grids within 0.06 point.
- [~] Fitted text in a table cell spreads short lines and compresses long ones. All 106 generated
  strings broke on the same lines as Word 2021 in compatibility modes 14 and 15. Glyph widths can
  differ slightly. Lists, tabs, hidden runs and objects between runs use ordinary wrapping.
- [x] A fitted cell without a preferred width uses its width in the grid. A fixed-width cell marked noWrap can wrap text and gives up its preferred width only once other cells reach their minimum (word-stops-tables.docx TS7, word-stops-tables2.docx TS12 and TS13)
- [x] Which border wins between two cells, by the corrected rules of [MS-OI29500] 2.1.169; diagonal borders as plain lines
- [x] Header rows on every page with their own lines, together at least where they begin; rows that break across pages, and that may not. Header rows are not divided, before Word 2013 also those further down; since then they stay together where the table begins, and with the row below them (tdf58944-repeating-table-header.docx, and 220 tables asked).
  Pages with no room beside them are without them; Word 2010 lets the rows run off the page there, which is not copied. Widow control in cells from Word 2013 on
- [x] A merged cell carries the header to the bottom of that cell. A header taller than the page leaves the next page to the body. A row or paragraph kept together breaks between pages even in a section of several columns (word-stops-tables.docx RW5b, RW10, RW11 and word-stops-rows2.docx RW18, RW19)
- [x] The grid keeps the width of the column where the table began, including where the next column is narrower (word-watertight-stops.docx SP16)
- [x] Hiding the final mark of a cell leaves room for a floating table in it, including the parts that continue on later pages. 0339-docx.docx now has all five pages. Two of the four page breaks still differ from Word.
- [x] A style unrelated to Normal Table starts with zero cell margins. Word takes the row height from a conditional style or from the row itself, while the base style can keep rows together (word-stops-tables.docx TS1 to TS5 and word-stops-tables2.docx TS10, TS14 and TS15)
- [x] Tables in cells, alignment, indents, right-to-left tables
- [x] Below compatibility mode 15 tables stand out by the margins of their cells on both sides, and percentages are of that width (so in 114 of 117 grids that Word saved); tables in cells do not. LibreOffice leaves some of them (Aspose's Tables.docx) where newer ones are
- [x] Tables that float, in headers too, with their footnotes, and across pages: the next part is at the top of the page, unless `doNotBreakWrappedTables`. In mode 15 their borders stand within their place, below that half of the outer ones reaches out of it
- [x] In DOC, paragraphs in a floating table can carry the position of that table. Rows split across pages as usual unless their first paragraph asks to stay with the next (`0352-doc.doc`).
- [x] DOCX floating table positions use Word’s one-twip adjustment. An empty position has no effect. Notes, comments and text boxes retain the XML and lay out the table in line, as described in [MS-OI29500 §2.1.162](https://learn.microsoft.com/en-us/openspecs/office_standards/ms-oi29500/4175e818-958f-4b4f-b6f7-17003f1721b5).
- [x] Header rows of tables that float are repeated, as Word does it today. It did not up to 2016: two files saved by it break accordingly, three by newer ones the other way
- [x] Text beside the first part of such a table if the document wants it (`allowTextAfterFloatingTableBreak`), else beside the last part
- [x] Text that runs down and up in cells; letters of East Asia stay upright in `tbRl`, and in the cells of a section that runs down
- [x] Breaks of pages and columns in cells are nothing, not even the end of a line, as in LibreOffice. Of 81 files with such breaks three depend on it, and all three come closer to Word's pages so
- [-] Pages of a table side by side: Word has none

## What floats (§20.4)

- [x] Anchors relative to page, margin, column, character, paragraph, line and the four margins (inside and outside too), by offset, alignment and percent. On even pages inside and outside are the other way round, whatever the margins do; on the page they are half as far from the edge as the header or the footer for heights, and frames and tables at a side of the page stand in the margin there beside the text (asked of Word with 100 of them, `ask/inside`)
- [x] Text around: square, tight and through (by the polygon), above and below, none; on both sides, one, or the larger
- [x] Behind and before the text, by z-order; in headers (the body goes around them; the text of the header itself goes over them until Word 2010), in cells, in notes
- [x] Objects that must not overlap (`allowOverlap="0"`) go beside each other at the same height, to the left if they are aligned right. That they go below where the page has no room is a guess
- [x] In Word 2013 and later an object wrapped by text can move up to fit between its anchor line and the end of the text.
  Otherwise it takes its paragraph to the next page. Earlier modes allow it into the bottom margin (`0527-doc.doc`, `862232.rtf`),
  but the space below a paragraph beside an object must still fit (`testWORD_numbered_list.doc`). Objects with no wrapping can extend off the paper.
- [x] Distances from a paragraph count from the top of the space above it, and in Word the "character" is the one before the anchor (word-floats2.docx G19, word-stops-drawings.docx DR3)
- [x] Text keeps 9 pt from the left and the right of an object of a .docx that does not say how far (`distL`, `distR`), and nothing above and below
- [x] Reach of effects counts when an object is aligned; the space above a paragraph and a first-line indent go around an object with the first line; in a justified line a word alone in the last gap stands at its end
- [x] Text goes into gaps of a quarter of an inch and more, beside drawings, frames and tables alike: Word uses 18 points, not 17.5 (asked in the modes 11, 12, 14 and 15). Beside a frame it wants an inch up to mode 14: 73 is enough, 71 not. The 54 and 30 points that stood here for tables were wrong: 24 are enough, also where the table goes on on the next page. Without pages 54, to be readable. A word or picture wider than the gap goes below the object
- [x] Up to mode 14 it is the text in a floating table that is placed, not its border: at the left, in the middle and at the right, by the margins of the first and the last cell (30 places asked in each mode)
- [x] A frame holds the tables whose rows stand in it, with the paragraphs around them (0187-doc.doc). Word goes by the first paragraph of a row
- [x] A horizontal frame with no width fits a single paragraph and takes the whole column for several. When either frame
  prohibits overlap, the next one goes beside the first including both frames' margins, or below it. Checked in Word 2021 with 64 RTFs.
- [ ] Of a table with some rows in a frame Word takes those out of it; ours leaves the table where it is
- [x] Text keeps out of the line, shadow and glow of an object too, and its outline turns with it: in eight files the lines end as in Word's own pictures of them, but for one beside a turned shape with a glow
- [x] A cell reaches as far down as what floats in it, if text goes around that; the row goes to the next page if it does not fit
- [x] When a row splits across pages, a wrapped picture too low for its cell takes the paragraph to the next page
  since Word 2013 (`tdf172156.docx`). Earlier modes can move the picture up. Checked in Word 2021 in 36 cases.
- [x] In cells page and margins are the cell's, also at its bottom and in its middle. Below compatibility mode 15 what is not to be laid out in its cell (`layoutInCell`) is placed on the page
- [~] That goes for what no text goes around: the rest stays in the cell, whose lines go around it there
- [ ] Seen in one file: Word draws the thick line of a VML box with its size in percent inside of it (TechnologyFax_TP10067041.dotx)
- [x] Horizontal rules (`o:hr`): width in percent of the column, alignment
- [x] Something found late moves text above it on the page; an anchor that is pushed to the next page takes its object along
- [x] `through`: text goes into the holes of the polygon too
- [x] Shapes, groups, charts, pictures and text effects are drawn by `core/drawing/paint`: see drawing.md. After an edit they are the same items of the scene, also further down the page, as long as they, their size and the text in them are the same
- [x] Text in shapes, turned, aligned, growing the shape; linked text boxes. The margins are measured from the inside of the outline, also of one that is invisible but has a width: seen in the heights of about 30 boxes, and taken to be the same at the sides
- [x] Columns within text boxes, also from right to left. Selection, keyboard navigation, hit testing and accessible text follow the same columns through linked boxes.
- [x] In Word boxes `mongolianVert`, `wordArtVert` and `wordArtVertRtl` turn the lines clockwise and progress from the left.
  Checked the three anchors, unequal margins, line breaks and multiple paragraphs in Word 2021, including the direction in `tdf149551_mongolianVert.docx`.
- [x] What does not fit into a shape is cut off above and below its margins, but not at the sides of them, and text in the middle or at the bottom never begins above the top, as the
  clips and places in Word's own EMF thumbnails say
- [x] Letters filled with gradients and pictures, with dashed outlines, shadows, glow and reflections (`w14`), as in shapes; the 3D of a text box as a whole
- [-] The 3D of single runs (`w14:scene3d`, `w14:props3d`): kept, not drawn. Bodies of letters are made for a whole text (see drawing.md), not in the middle of a line

## Notes (§17.11)

- [x] Footnotes on the page of their reference, at its bottom or beneath the text, in columns and tables.
  Long ones go on to the next page. A split note gives back room for lines kept with its reference (`word-probes.docx` U2j).
  Word reserves the spacing below the last note.
- [x] In columns, a paragraph with `keepLines` tries a wider column. If even that is too narrow it starts on a fresh page and goes on from page to page. A footnote too tall to keep together gets pages of its own (`word-keep-together.docx`, `word-column-stops.docx` CS3–CS9 and `word-notes-across-pages.docx` NP2).
- [~] A breakable row leaves room for the note at its reference line before fitting later lines (`0957-doc.doc`).
  Matched 119 of 144 generated Word 2021 documents. In Word 2010 mode with two long notes and a
  minimum row height, Word sometimes delays a note until the next page or overlaps it with the row.
  TenOffice reserves space for the notes even in these cases.
- [x] Through mode 14 the footnotes of each column sit directly below that column. In mode 15 they balance across the page.
  Measured in Word 2021 with 40 DOCX and RTF examples, including notes that continue in another column (`forcepoint-3.rtf`).
- [x] A page of continued footnotes after a section ends uses the next section's paper size and the previous section's
  margins, columns and headers. Checked against 22 generated RTF and DOCX exports from Word 2021.
- [x] The empty paragraph at the end of a section: no line below text, one below a table since Word 2013, and right after a table or frame beside the text it stays behind that
- [x] Endnotes at the end of the document or of each section, below the space that the text above them has below it
- [x] Numbers by document, section and page, in any format, from any start, and marks of one's own
- [x] The line above notes, and a document's own text in place of it
- [x] The notice that notes go on on the next page (`continuationNotice`)

## Fields

- [x] PAGE, NUMPAGES, SECTION, SECTIONPAGES with their formats, which look like the first letter of the field's code, or like the old result with `\\* MERGEFORMAT` (asked of Word 2021 with 34 fields); pages that say how many there are are made again when that is known
- [x] STYLEREF in headers and footers: the first or last on the page, or the one before; its text or its number
  with the enclosing levels (`\r`, `\w`), without them (`\n`), without the outer words and punctuation (`\s`) or without the literal words (`\t`), checked against Word 2021's printed headers
- [x] FILENAME in headers and footers when given a filename, including the path with `\p`. In `913180.rtf` this restores
  the height of the footer and puts the words back on their lines on all 15 pages. Word keeps the saved result in the body.
- [x] DATE and TIME when given a time, and locked fields. Of the page fields only PAGE and NUMPAGES in headers and footers
  update even when locked, as seen in PDFs from Word 2021 for DOCX and RTF.
- [x] LISTNUM, AUTONUM, AUTONUMLGL, AUTONUMOUT, for which files hold no result
- [x] PAGEREF follows the bookmark when the pages are known, with the section's numbering, relative references and numeric pictures.
  PAGE and SECTION inside a continued note use its mark in the text. All 2,850 word positions agree with Word in
  `word-page-fields.docx`, `word-imported-bookmarks.docx`, `word-watertight-fields.docx` and `word-watertight-settings.docx`.
- [~] One relative reference from a footnote in `word-stops-fields.docx` NF4 gives page 1 in Word's PDF. The target and the note are both on page 2, which is what is shown here.
- [~] Other fields, including the rest of a table of contents, show the result they were saved with until updated
- [x] Links in tables of contents, and what REF and PAGEREF say, do not look like links, though their style says so (`resolve/links.ts`)
- [x] Where text leads, of links and of HYPERLINK fields, goes along to the scene, for PDFs and for those who have the page read to them
- [x] Field codes instead of results, as an option

## Views

- [x] Tracked changes: all marked (colors by author, underlined, struck, moved in green, bars beside the lines, also those in tables), marked only by bars, as accepted, as before
- [x] Rows of tables that were inserted or deleted: colored, or left out of the view they do not belong to. [~] Single cells are only colored
- [x] The paragraph mark at the end of a cell, when deleted or moved away, leaves one with the default spacing.
  Measured in Word 2021 with the paragraph, table style and document each giving a different spacing (`TC-table-rowDND.docx`).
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
- [x] Footers with NUMPAGES share the same section counts across edits. In a generated document with 600 sections
  on 600 pages, median layout time per edit went from 6 to 3 ms on server2 with fixed fonts.
- [x] Points to positions and back in the body, cells, headers, notes, frames and shapes, also where text is turned
- [x] Selection rectangles, up and down by lines and pages, start and end of a line
- [x] Drawings, column and row edges of tables under the pointer
- [x] Up and down through linked text boxes; into a shape (`enterShape`) and out of it (`leaveShape`), to before or after its anchor
- [x] Far places in very long documents without what is before them (`startingAt`, `placeOf`, `pageOf`, `reaches`): the pages before are guessed from the lines there are. `count` is a guess until all is laid out

## Open, with the files that show it

`test/word-layout.corpus.ts --marked` compares where pages begin with Word's marks. Of 448 multi-page files on server2, 94.4% have the same page count.
85.8% of page breaks match Word, and 83.3% of files match at every break. The edit check found no differences from a fresh layout.
Four damaged packages were rejected before layout. The probes are in
`docx-js/scripts/layout-probes/` with Word's own PDFs in `~/tenoffice/reference-word` on server1 (`test/word-positions.corpus.ts --pdf`).

- [x] The page marks of tdf104492.docx and tdf58944-repeating-table-header.docx match Word again.
- [ ] The second page of tdf38575_fullWidthLine.docx starts late. floattable-wrap-on-all-pages.docx has one extra page.
- [x] A word alone in the only gap of a justified line, to the right of an object, stands at its end (`word-stops-drawings.docx` page 29).
- [ ] An object placed above the top of the page's text by its paragraph (DR9), beside notes (DR10c), an indented table beside an object (DR11b), a VML box as high as its text (DR1c)
- [x] Word keeps one full line with a drawing taller than the page of text (`word-floats2.docx` G16). A floating table separates the spacing of paragraphs. Text clears its outer borders and a second table that forbids overlap can stand alongside it (`word-floats3.docx` H9, H10, H14b).
- [ ] For unstyled tables with no explicit indent, Word may supply a different indent when the margins or spacing change.
- [x] All 24 pages and all 2,588 words in `word-rules2.docx`, including Q5 to Q7, match Word's positions.
- [ ] Other probes: KE8b, KE9a, HD4b, HD7 to HD9a, CO1a, GT1, VM4, VM8, VM14, NT21, GR13
- [ ] Without a common cause: 0047-docx.docx, 0075-docx.docx, 435413.docx, 45690.docm, "Merged table.docx", test_segfault_while_save.docx, tdf115719b.docx, 236054, 409409, 649344
- [ ] syncfusion Find-and-replace-text-with-page-break/Data/Input.docx: Word's first page ends after "Mountain-200"
- [ ] Older documents: a floating table's border is one cell margin further left (0960-doc.doc); a shape placed by the column beside a picture (003646.doc); automatic space of exactly 5 and 10 points with `doNotUseHTMLParagraphAutoSpacing` (0785-doc.doc)
- [ ] Without pages, OpenDocument-v1.4 part 2 is 1.5 points off after edits
- [ ] Rules settled by Word's PDFs that have no test of their own: endnotes in balanced columns, room for what goes on of them, a multiple of the line height at the bottom of a page, notes on the grid of their section, a merged cell cut at the foot of a page, `adjustLineHeightInTable`

The worst docx of the comparison with LibreOffice of 2026-12-26 (compare/word/2026-12-26T051542):

- [x] merge_paragraph_tpl.docx has as many pages as LibreOffice's now. 59708.docx (first page without a header), "Изменение настроек таблиц по умолчанию.docx" (Word says 8 pages), fp-00-control.docx and mendeley_citations.docx (Word's present defaults) are as Word does it
- [ ] expected-regression-loops-resolve-long.docx: 5 pages for 4, a chain of paragraphs kept together in cells. That rule is changed now, the file not looked at again
- [ ] paragraph_run_hyperlink.docx: the width of tables with room between the cells, see above
- [ ] 598299.docx: ours seems to begin its pages where Word's marks are (page 2 "help provide funding"), not confirmed
- [ ] equations.docx and MathEquation/Examples/Example.docx: "13" without serifs, lines in a matrix that LibreOffice does not show: not looked at

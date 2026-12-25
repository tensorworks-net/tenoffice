# Laying out Word documents (`word/layout`)

ECMA-376 part 1 §17, as Word does it according to [MS-OI29500], and where those say nothing, as Word's own page marks in the corpus show
(`test/word-layout.corpus.ts`).

## Pages and sections (§17.6)

- [x] Page size, margins, exact (negative) margins, gutter at the left, at the right in right-to-left sections, at the top; mirrored margins
- [x] Section starts: next page, continuous, even page, odd page (with the blank page before it), next column
- [x] Several sections on a page, also with columns of their own. One on other paper always starts a page
- [x] Columns, even and of different widths, from the right in right-to-left sections, with a line between them
- [x] Columns of equal length before a continuous break
- [x] Vertical alignment: top, center, bottom, justified. Only on pages that hold one section
- [x] Page numbers: start, format, going on from section to section
- [ ] Page numbers with the chapter in them (`chapStyle`)
- [x] Headers and footers for the first page, even and other pages, from the section before if there are none; they push the text away when they grow
- [x] Page borders, measured from the page or the text, on all, the first or all but the first page, before or behind the text
- [-] Page borders made of pictures (apples, hearts…): the pictures are Microsoft's and not in the file. Nothing is drawn
- [x] Page color and other backgrounds. Word itself shows them on the screen and prints them only if told to
- [x] Line numbers: every so many, start, distance, anew by page or section or never, suppressed by paragraph
- [~] Document grid (`docGrid`): the height of lines. The number of characters in a line is not kept to
- [ ] Sections whose text runs down the page (`textDirection` of a section): laid out as if it ran across
- [-] Book fold, two pages on one sheet: a matter of printing

## Paragraphs (§17.3.1)

- [x] Space above and below: the larger of the two between paragraphs, both of them with `doNotUseHTMLParagraphAutoSpacing`; automatic; in lines; contextual
- [x] Space above is dropped at the top of a page unless a break or the start of the document put the paragraph there
- [x] Keep with next (chains too, up to a page), keep lines together, widow and orphan control, page break before
- [x] Page and column breaks within paragraphs; the empty rest after one stays on the page unless `splitPgBreakAndParaMark`
- [x] Borders and shading, joined for equal neighbors, with a line between, the bar
- [x] Frames and drop caps, in the text and in the margin, with text around them
- [x] Hidden text and hidden paragraph marks
- [x] A break that clears what floats (`w:br w:clear`), on the left, the right or both sides

## Tables (§17.4)

- [x] Column widths: fixed; from the saved grid; fitted to the content when words would be broken; percent; what cells ask for
- [x] Spans, vertical merges (also across pages), columns left out before and after a row
- [x] Row heights: at least, exact (what does not fit is cut off); hidden rows
- [x] Cell margins, cell spacing, vertical alignment, shading, conditional formats
- [x] Which border wins between two cells, by the corrected rules of [MS-OI29500] 2.1.169; diagonal borders as plain lines
- [x] Header rows on every page; rows that break across pages, and that may not
- [x] Tables in cells, tables that float, alignment, indents, right-to-left tables
- [x] Text that runs down and up in cells; letters of East Asia stay upright in `tbRl`
- [-] Pages of a table side by side: Word has none

## What floats (§20.4)

- [x] Anchors relative to page, margin, column, character, paragraph, line and the four margins (inside and outside too), by offset, alignment and percent
- [x] Text around: square, tight and through (by the polygon), above and below, none; on both sides, one, or the larger
- [x] Behind and before the text, by z-order; in headers (the body goes around them), in cells, in notes
- [x] Objects that must not overlap move down
- [x] Something found late moves text above it on the page; an anchor that is pushed to the next page takes its object along
- [~] `through`: text does not go into holes of the polygon, as with `tight`
- [~] Shapes other than rectangles: see drawing.md for what is drawn. Their text goes into the whole box
- [x] Text in shapes, turned, aligned, growing the shape; linked text boxes

## Notes (§17.11)

- [x] Footnotes on the page of their reference, at its bottom or beneath the text, in columns, in tables; long ones go on on the next page
- [x] Endnotes at the end of the document or of each section
- [x] Numbers by document, section and page, in any format, from any start, and marks of one's own
- [x] The line above notes, and a document's own text in place of it
- [ ] The notice that notes go on on the next page (`continuationNotice`)

## Fields

- [x] PAGE, NUMPAGES, SECTION, SECTIONPAGES with their formats; pages that say how many there are are made again when that is known
- [x] STYLEREF in headers and footers: the first or last on the page, or the one before; its text or its number
- [~] All others show the result they were saved with, PAGEREF and tables of contents too, as in Word until they are updated
- [x] Field codes instead of results, as an option

## Views

- [x] Tracked changes: all marked (colors by author, underlined, struck, moved in green, bars beside the lines), marked only by bars, as accepted, as before
- [ ] Rows and cells of tables that were inserted or deleted: shown as if there were no change
- [x] What comments are on, as ranges and rectangles. The balloons are the application's
- [~] Equations: their letters in a line. Setting them needs `core/math`
- [x] Ruby

## For the editor

- [x] Pages one at a time; the first is there without the others
- [x] After an edit only the pages it changes are laid out: about 2 ms a keystroke in 400 pages, without what measuring fonts takes (`test/word-layout.speed.ts`)
- [x] Points to positions and back in the body, cells, headers, notes, frames and shapes, also where text is turned
- [x] Selection rectangles, up and down by lines and pages, start and end of a line
- [x] Drawings, column and row edges of tables under the pointer
- [ ] Moving through linked text boxes and from the text into shapes

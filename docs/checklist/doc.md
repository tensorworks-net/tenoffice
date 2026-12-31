# The binary Word format (`src/word/doc/`)

`.doc` and `.dot`. [MS-DOC] is the specification for Word 97 to 2003 (and what Word 2007 and later write as "Word 97-2003 document"); Word 6 and 95 have no public
one that can be cited, their layout was worked out from the corpus and is upgraded to Word 97's when read. One table of data for each kind of formatting is used for
reading and writing (`character.ts`, `paragraph.ts`, `section.ts`, `row.ts`). `[r]`: only read, `[w]`: only written.

## The file (2.1–2.5, 2.9.38)

- [x] Compound file with `WordDocument`, `0Table` or `1Table`, `Data`; documents of Word 2 and 6 that have no compound file around them `[r]`
- [~] Word 2: text, characters, paragraphs, tables, sections, styles, fonts `[r]`. Not pictures: the corpus has one sound file, and that has none
- [x] FIB of all versions, its counts, and files whose newer parts are cut off
- [x] Piece table: pieces of one and two bytes a character, in any order, with their own modifications (Prm), as fast saves leave them `[r]`. Written as one piece
- [x] Pages of formatting (CHPX, PAPX, BTE), also for text that was saved fast, and `sprmPHugePapx` for what is too long
- [x] Damaged files: `test/doc.fuzz.ts` damages the streams of real ones at random. They are read or refused, never with a crash or a long wait
- [x] Speed: half of the 2,300 files are read in 19 ms and written in 25; the slowest take 2.2 s to read (6.7 MB) and 5.7 s to write (136 MB of pictures, packed and told apart by MD5)
- [x] Files with a password (2.2.6): RC4, RC4 with CryptoAPI, encrypted properties, objects in the Data stream `[r]`. Written with CryptoAPI and a key of 128 bits,
  the best that the format has, which is little today. The macros stay readable: the format encrypts no
  other storage (2.2.6), and Word's own protected file with macros has them so. The writer warns. LibreOffice opens them with the password and
  refuses a wrong one; it shows of embedded objects in them only the picture
- [x] XOR obfuscation (Word 95 and 97) `[r]`. No file of the corpus has it: tested with one made after the specification, its key worked out apart from our code
- [x] Properties (summary streams, custom ones), and from the associated strings where an older file has no streams
- [x] Macros are kept as a storage, and those of a `.docm` become one
- [x] Custom XML data and properties in `MsoDataStore` (2.1.5) travel between DOC and DOCX. The writer warns
  that a password on the binary document leaves this storage readable. Checks on 435 DOC files found the same
  bytes in every complete item and properties stream after both saves. Empty streams in `ofz18414-1.doc` were skipped.
- [x] Bibliography sources in the same store populate the citation model. Editing a source keeps its store ID.
  Removing the bibliography leaves unrelated items in place.
- [-] Toolbars, menus and keys that were changed (Tcg), AutoText (the glossary document of a template), saved undo, versions in one file, routing slips, selection,
  revision save ids: neither read nor kept
- [-] The state of the spelling and grammar checkers, layout caches (PLCs of heights, of pages)

## Text (2.4.1, 2.8)

- [x] Main text, footnotes, endnotes, headers, comments, text boxes of the text and of headers
- [x] With other texts the extra final mark repeats the formatting of the last paragraph of the main text and its mark. Word 2021 reads the page break, indents and alignment there.
- [x] Special characters: tabs, breaks (line, page, column, clearing), hyphens, fields, symbols (`sprmCSymbol`), dates and page numbers of old headers
- [x] Character sets of Word 2, 6 and 95 by font, also two bytes a character for East Asian ones `[r]`
- [x] Fields, one in the other, locked and dirty ones, with formatting in their code; links as HYPERLINK
- [x] Buttons (MACROBUTTON, GOTOBUTTON): what they show is in their code, and becomes their result
- [x] Phonetic guides (ruby): the EQ field that Word makes of them
- [x] Form fields: text, check boxes, lists (FFData), with macros and help, also in the shape that Word 95 gave them and later versions keep. A list has room for 25 entries (told with a warning)
- [x] Bookmarks, also of columns of a table. Names of more than 40 characters, which other programs have, are cut off, also in the links and fields that refer to them; ranges that may be edited and by whom
- [x] Smart tags with their properties
- [~] Custom XML around text (Word 2003): the marks are left out, the text stays. What element it was is not read
- [-] Content controls: the format has none, Word writes their text
- [~] Equations: objects of the Equation Editor are kept as objects with their picture. Those of newer documents are written in one line, as one types them in Word: x^2/(a+b)

## Notes, headers, comments (2.8.9–2.8.24, 2.9.13)

- [x] Footnotes and endnotes, numbered or with marks of their own, their numbering by section, the lines between text and notes
- [~] Notes can only be in the main text: those in headers, comments and text boxes are not written. Footnotes at the end of their section, which the format cannot say, come on their page (told with a warning)
- [x] Headers and footers: first, even and odd pages, the ones of the section before; of Word 6 and 95 those that the section says it has
- [x] Comments: author, initials, date, the text they are about, answers
- [-] Whether a comment is resolved: the format cannot say it

## Formatting of characters (2.6.1)

- [x] All modifications of [MS-DOC] that our model has a place for: 144 of 165 sprms. Each is listed with its number in the tables
- [x] Word 6 and 95: theirs, as those of Word 97 `[r]`
- [x] What styles switch on is switched off by the same modification again (toggles)
- [x] Tracked changes: inserted, deleted, moved as insertion and deletion, formatting that was changed; whether they are shown
- [-] `sprmCRsid…`, `sprmCNeedFontFixup`, `sprmCHresi`, `sprmCFMathPr` and the like: bookkeeping of Word's
- [-] Changes of the number of a field (`sprmCDispFldRMark`) and of paragraph numbers (`sprmPNumRM`): the model has no place for what a number was before

## Paragraphs, lists (2.6.2, 2.9.147–2.9.151)

- [x] Indents, spacing (in points, lines and automatic), tabs that a style has and a paragraph clears, borders, shading, frames and drop caps, East Asian settings
- [x] Stops at the same twip take the last setting there (`Issue206.docx`, `182611.docx`, `598299.docx`). Clearing 64 stops and adding 64 new ones fits in two changes.
- [x] Frames kept apart by `sprmPFNoAllowOverlap` (0x2462), including a paragraph that clears this setting of its style, in documents and templates
- [x] Lists (their tab, "list tab", is read as one to the left): definitions with nine levels, their text, picture bullets, single, multilevel and hybrid ones, overrides of start and level, names, levels with styles
- [x] A level of 12 skips the paragraph. When writing a ten-level Writer list, the ninth level is the last available and overrides stop there too.
- [x] LISTNUM names stay unique and within 255 UTF-16 units (`tdf153613`, `HC048-Excerpt`). Number placeholders after a non-BMP letter keep their position. Bullets treat `%1` as text.
- [x] The automatic numbers of Word 6 and 95 (ANLD) become lists that number the same, also with bullets or paragraphs without a number between them, in headings, and down the columns of a table `[r]`. Headings and bullets have them from their style, as in later files
- [ ] Those that count across the cells of a row: none of the 2,308 files has them, and they count down
- [~] What a list can say in other formats and not here: a custom number format such as `001` (told with a warning), and that its levels come from a list style (they are written with the list)
- [x] The numbers of 4,000 paragraphs of 700 files are those that LibreOffice counts, but for 40, where the file or its own text says otherwise
- [-] Old numbering (ANLD) that is left in documents of Word 97 and later without a list: in 500 real files it never says a number

## Tables (2.4.3, 2.6.3)

- [x] Cells, merged across and down, tables in cells, position, width, alignment, height of rows, repeated headings, rows that may break, direction of text
- [x] Borders of tables and cells, diagonal ones, none at all, shading, padding, space between cells, colors of all versions
- [x] Where a table begins: the format has the edge of a row, the model the text of the first cell of the first row, or since Word 2013 the edge of the table, and in a
  table within a cell the edge of its line. Checked on 27 of Word's tables with padding of their own
- [x] The padding of cells that files from before Word 2000 only say with the gap between them, that of the format where a newer document has no styles for tables, and whether a row may break as versions before and since Word 2002 say it
- [x] Table styles with their conditional formatting and the padding of their cells. Rows of a table with a style are written twice, as Word does: with the style for those that know such styles,
  and with all that it says for the others. What it says of the text that the defaults of the document would undo is written into the cells
- [x] Columns without a width, as other programs leave them, are written with what a cell asks for or a share of what is left
- [x] Rows that were inserted or deleted, properties of tables that were changed
- [~] Rows with more than 63 cells wrap onto additional rows on save, preserving cell content in reading order

## Sections (2.6.4)

- [x] Unequal columns written to DOC have at least 718 twips each. Narrow RTF spacers take room from the gap before the next column moves (`284215.rtf`, `359646.rtf`, `735038.rtf`).
- [x] Page, margins, gutter, columns, page and line numbers, borders of pages, vertical alignment, grid, direction, kind of break, paper source,
  numbering of notes
- [~] Tracked changes of sections: what was there before is read. Written is only that there was a change, by whom and when, since LibreOffice takes what
  was for what is. The writer warns

## Styles, fonts, settings (2.9.271, 2.9.90, 2.7)

- [x] Paragraph, character, table and list styles with what they are based on, the next and the linked one; the names Word knows by number, each once; how unused ones are listed
- [x] What a document says about all text is written into the styles that are based on nothing; fonts of a theme by their names
- [x] Fonts with their other name, family, pitch, character set and signature, by which a program without the font chooses another one
- [x] Fonts that are in the file, each face as Embedded OpenType: read from Word's own files and written back whole, those that the text uses
- [x] Settings of all versions of the DOP that our model has, and the compatibility switches of w:compat; document variables
- [x] The compatibility switches that newer versions of Word turn on in documents of older ones, by the size of the DOP; counted in the files of the corpus
- [x] The theme that Word 2007 adds, with its color map: two of three files have one. It is read and written, with the FIB of 2007 that has room for it. Word itself takes no notice of it: text and shapes have the colors themselves, and charts a theme of their own

## Drawings (2.9.190, 2.9.253, [MS-ODRAW])

- [x] Pictures in the line: metafiles, PNG, JPEG, TIFF, DIB, PICT; GIF is written as PNG, of others such as SVG the writer warns; the line around them, as a border; those before Word 97 with their picture in the Data stream `[r]`
- [x] Drawings beside the text, in the text and in headers: position, wrapping, order. What shapes can be is the Office Art reader's and writer's (`core/ole/art`)
- [x] The drawn objects of Word 6 and 95 (lines, boxes with and without text, ellipses, arcs, polylines), which a quarter of these files have, become shapes, with their place, order and texts `[r]`. Groups and callouts are
  read as RTF has them; no file of the corpus has one
- [x] Shapes in the line: their field with a drawing in it, and a picture with nothing in it that keeps the room
- [x] Groups with room around their children, which old groups cannot have: a shape that is not seen keeps it, and is left out again when read
- [x] Child shapes with the same ID still refer to their own text boxes after conversion from DOCX (`tdf66039`, `tdf147126`, `tdf147199`).
- [x] Text in shapes, including labels positioned separately from their outlines and copies of the same shape in a group
- [x] Linked boxes in the main text and headers are numbered independently. Deleting an intermediate box keeps the remaining links in order. The writer determines their shape numbers without encoding pictures and drawings a second time.
- [x] OLE objects with their data, picture and program, as package too (also of programs we do not know), in the text and beside it, also where Word 95 has the picture only in the object's storage. Those of Microsoft Graph are read as charts as well
- [x] Links of floating pictures and shapes, also in groups; in a line of text they are a HYPERLINK field around the picture
- [x] Documents that are only linked are a LINK field with their picture, as Word has it
- [~] ActiveX controls: their picture
- [x] What Word 2007 and later put beside a shape (the DrawingML in metroBlob): effects, themes, newer shapes, also for the shapes in a group
- [x] Charts and diagrams of newer documents are written as shapes, with the chart or diagram itself beside them, as Word does; a chart has the document's theme as its own. No Word was there to open one
- [~] Ink is written as its picture, if it has one
- [~] A chart or shape can only be in the main text and in headers. Of those in notes, comments and text boxes (one in two hundred documents, none of them a doc) the text is written, in the line where the shape was, and all of a picture
- [x] The color or fill of the pages

## How it looks beside LibreOffice

150 files at random, 100 of Word 97 and later and 50 of Word 6 and 95 (`tools/compare/run.ts`): on average 72 for the newer ones, every other one above 90, and 52 for the old ones. All
that differ clearly were looked at, and the values checked in the file itself.

- [x] What was read wrongly is corrected: the drawn objects of Word 6 and 95, the entry chosen in a form's list, fonts that are in the file
- [x] Where LibreOffice differs and the file is with us. Most often: an empty paragraph, and the number of a list item without text, get the formatting of the mark before them, which moves all that
  follows. In Word 6 and 95 it loses headers, footers, side lines and direct formatting, moves the last item of a list one level in and shows numbers that are not there. It does not follow pages
  centered from top to bottom, mirrored margins of sections that begin on an even page, and blank pages; it pushes shapes back that go beyond the right edge of the page
- [ ] What is left for the layout, with the files that show it: header rows too high for the rest of the page, shapes beside a wrapped picture, floating tables over several pages, automatic space at
  the edges of cells, paragraphs that their style hides, text that ends just before a tab stop
- [-] A file whose pages of formatting count their positions otherwise than its text (`Bug48075.doc`): shown without formatting. LibreOffice gives all of it that of the first paragraph
- [x] The number of pages against the one that Word left in the file, for files with the fonts we have: `test/doc-pages.corpus.ts`. Two of three are the same; of eight others looked at singly, LibreOffice has our number in seven

## Writing

- [x] What the format cannot say is told with a warning, once for each kind of thing: equations, content controls, notes outside the main text, charts, resolved comments…
- [x] The same document gives the same file, except with a password. What was read, written and read again is the same: `test/doc-write.corpus.ts`. In about 2,000 files that
  are not damaged on purpose all that still differs was looked at: other names for the same style or place, defaults that are written out, sizes rounded to twips
- [x] Its structure is checked against what [MS-DOC], [MS-ODRAW] and [MS-CFB] demand, by code that shares nothing with the reader (`test/strict/`): positions, tables of positions, pieces, pages of
  formatting, values and places of all modifications, ends of cells and rows, styles, lists, notes, fields, bookmarks, drawings, sectors. A rule is there if Word's own files keep it:
  `test/doc-strict.corpus.ts --by Microsoft`, and `--ours` for what we write. Each test of the writer checks its file with it
- [x] All 2,431 readable Writer and Word files in the Apache OpenOffice archive passed the checks after conversion to DOC, including both `Meloman` manuals. Seven damaged ODTs were refused.
- [~] What is written was opened in LibreOffice. No Word was there to open it
- [x] What LibreOffice draws of our file beside what it draws of the original (`tools/compare/converted.ts`), 60 files each. Corrected by it: the code of fields that only mark something (XE, TC) is
  marked as Word does (sprmCFFldVanish), or it is shown as text; a line thinner than an eighth of a point is one of an eighth, as none at all is drawn thicker; lines that are at least 0 high stay so
- [x] Read from doc, a document asks for the size and alignment of Normal in tables if no style of a table has its own (`src/word/resolve/strict.ts`): doc has no such setting, and in a docx LibreOffice
  takes 10 points without it

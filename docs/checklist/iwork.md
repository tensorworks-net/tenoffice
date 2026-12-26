# Pages, Numbers and Keynote

Apple publishes no specification. Everything here was found in files (`tools/iwa/show.ts` shows what is in one; samples are in
`tools/corpus/sources.json`: iwork, numbers-parser, keynote-parser, docling-other, tika-other, libreoffice-other). What is a guess says so.

## State

- [x] The package: zip, `Index.zip` inside, all in one directory; Snappy; objects; references (`core/iwa/archive.ts`, `snappy.ts`, `message.ts`)
- [~] **Numbers, read** (`sheets/numbers`): every table is a sheet, everything else on a sheet of Numbers is a sheet "… - Drawings". Values, formulas,
  formats, borders, fills, merged cells, highlighting rules, comments, menus, boxes to tick, charts, pictures, shapes, page setup. All
  samples are read. Of 15,209 formulas our engine gave the stored value for 13,013; most others are function 297 (without a name here, so only the
  value is kept), pivot tables, stock prices and TODAY. Compared by eye with Apple's previews: attendance, my_stocks, personal_budget, table_and_charts, more_types
- [ ] Numbers: the background of a sheet, labels at the values of charts, rounded bars, categories and pivots (only their values are there), forms
- [~] **Pages, read** (`word/pages`): text, styles, lists, links, comments, sections, columns, headers and footers, tables, pictures, shapes, page layout. Four
  samples were looked at (term_paper, modern_novel, eternal_sunshine, pages_2013), the first two pages of the novel beside Apple's preview
- [ ] Pages: a rotated and cropped picture is in the wrong place (cover of eternal_sunshine: it should fill the page, see its `preview.jpg`)
- [ ] Pages: no sample has footnotes, a table of contents, tracked changes or several columns, so 2008 (notes) and 2024 (columns) are read as guessed.
  Pages_4.pages and Pages_5.pages (libreoffice-other/writerperfect, on server1) have not been tried
- [~] Pages: what lies on page 5 is anchored to the paragraph that page 5 is *reckoned* to begin with (`places.ts`); exact only where pages were ended by hand
- [ ] Neither reader is in `tools/fuzz.ts`, the bombs or `test/hostile` yet. Each has a test that damages a small file in 400 places
- [ ] **Keynote** is not read; `sniff` says "a Keynote presentation". What is known of it is below, and `core/iwa/drawing.ts` reads its shapes
- [ ] Files of 2009 and before (`index.xml`, `index.apxl`, perhaps `.gz`): named by `sniff`, not read
- [ ] The preview (`preview.jpg`, `QuickLook/Preview.pdf`) as what is shown when nothing else can be read
- [x] A file with a password (`.iwph`, `.iwpv2`) says that it has one; it cannot be opened with it
- [-] Writing: without a specification no file could be promised to open

## The package

`.iwa`: blocks of a byte 0, three bytes of length (little endian) and raw Snappy without checksums. Unpacked: a varint with the length of an ArchiveInfo
{1 id, 2 MessageInfo {1 type, 3 length}}, then the message, and again. Messages are protobuf. A reference is a message whose field 1 is the id of
an object. Field numbers often follow the alphabetical order of Apple's property names, which helps to guess.

Object 1 is the document: type 10000 is Pages, 1 is Numbers or Keynote. Types below 200 mean something else in each program. Data (pictures) are in type 11006, field 4
{1 id, 3 name wished for, 4 file name in `Data/`, 5 path of a resource of Apple's, which is not in the file}.

## Text

- Storage 2001: 1 kind (0 body, 1 header, absent for boxes and cells), 3 text, and lists of runs `{1: [{1 first letter, 2 → object}]}`: 5 paragraph styles, 6 list levels, 7 list
  styles, 8 character styles, 9 attachments, 11 smart fields, 12 columns, 14 numbers that lists start with, 17 sections, 19 language, 23 comments (guess), 28 drop caps
- `\n`, `\f` (page ends) and U+0004 (section ends) each end a paragraph. U+FFFC is an attachment. A paragraph style run without an object goes on with the one before; a character style run without one is none
- Attachment 2003 {1 → drawable, 3 across, 5 down from the paragraph; may be NaN}. 2043 number {1.2 = 0 page number, else number of pages}. 2008 footnote (guess)
- Smart fields: 2032 link {2 address}, 2034 date {2 pattern, 4 date}, 2036 mail merge, 2031 placeholder, 2014 comment {2 → 3056}
- Comment 3056 {1 text, 2.1 date, 3 → author 212 {1 name}, 4 → replies}
- Dates are seconds since the beginning of 2001

## Styles

Field 1 of a style: 1 name, 2 identifier, 3 → parent, 4 is a variation, 5 → stylesheet (401). In 2025 this is one level further in.

- Character (field 11 of 2021 and 2022): 1 bold, 2 italic, 3 size, 5 PostScript name of the font, 7 color, 10 raised/lowered, 11 underline, 12 strikethrough, 13 capitals (1 all, 2 small), 14 baseline, 15 kerning, 16 ligatures,
  17–19 outline, 21 shadow, 23/29 colors of lines, 26 background, 27 tracking, 46 fill
- Paragraph (field 12 of 2022): 1 alignment (0 left, 1 right, 2 center, 3 justified, 4 natural), 4 default tab, 6 fill, 7 first line (absolute), 8 hyphenate, 9 keep lines, 10 keep with next, 11 left indent, 13 line spacing
  {1 mode, 2 amount}, 14 new page, 15/17/18 rules, 19 right indent, 20 after, 21 before, 25 tabs {1 position, 2 alignment, 3 leader}, 26 widows, 32 border, 40 → list style, 42 → following style
- List 2023, one entry for each of nine levels: 11 kind (0 none, 1 picture, 2 text, 3 number), 12 text indents (in sizes of the text), 13 label indents (points), 14 size of the label, 15 number type, 16 texts, 17 pictures, 21 color,
  23 font, 25 tiered. Number types: 0 "1.", 1 "(1)", 2 "1)", then the same three each for I, i, A, a from 3 on; 30 and 39 Chinese, 48 circled
- Color {1 model (1 rgb, 2 cmyk, 3 white), 3–6 rgba, 7–10 cmyk, 11 white, 12 rgb space (1 sRGB, 2 P3)}. Stroke {1 color, 2 width, 3 cap, 4 join, 6 pattern {1 kind (0 dashes, 1 solid, 2 none), 3 count, 4 lengths}, 7 brush, 8 frame}
- Fill {1 color | 2 gradient {1 kind, 2 stops {1 color, 2 at, 3 middle}, 5.2 angle in radians} | 3 picture {2 how (0 natural, 1 stretch, 2 tile, 3 fill, 4 fit), 6 data}}; an empty message is no fill
- Shape style 2025.11 {1 fill, 2 stroke, 3 opacity, 4 shadow, 5 reflection, 6/7 line ends}; its text {1 shrink, 2 anchor, 4 columns, 6 padding, 10 → paragraph style}. Media style 3016.11 {1 stroke, 2 opacity, 3 shadow}

## Drawings

- Every drawable: 1 geometry {1 position, 2 size, 3 flags, 4 angle in degrees, taken as counterclockwise but not verified}, 2 parent, 3 wrap, 4 link, 5 locked, 8 description, 10 title, 11 caption
- Wrap {1 kind (0 in the text, 1 around, 2 above and below (guess), 4 none), 3 fit (1 contour), 4 margin}
- 2011 shape {1 {1 drawable, 2 → style, 3 path {1/2 flipped, 5 bezier {2 natural size, 3 {1 elements {1 kind (1 move, 2 line, 3 quadratic, 4 cubic, 5 close), 2 points}}}}}, 2 or 4 → text}
- 3005 picture {1, 3 → style, 5 → mask 3006 (its geometry is relative to the picture), 9 natural size, 11 data}; 3007 film {14 film, 15 poster}; 3008 group {2 children}
- 5021 chart {1 drawable: the box of the *values* only; 10000 {1 kind (1 column, 2 bar, 3 line, 4 area, 5 pie, 6–8 stacked, 9 scatter, 10 mixed, 11 two axes, 12–19 3-D, 20–23 with a slider, 24 bubble, 25/26 donut, 27 radar), 3 legend, counted from the
  middle of that box, 7 grid {1 series names, 2 category names, 3 series}, 8 → 12006 where the values come from, 10 → 5023 {21 legend shown, 22 title shown, 23 title, 27 hole}, 14 → value axes, 16 → category axis 5027, 17 → series styles 5028}}

## Tables

- 6000 {1 drawable, 2 → 6001}. 6001: 1 id, 3 → style 6003, 4 store, 6 rows, 7 columns, 8 name, 9 header rows, 10 header columns, 11 footer rows, 12/13 frozen, 16/17 usual size, 18–21 → cell styles of body, header row, header column, footer, 22 name shown,
  24–27 → text styles of the same, 47 merged cells (as formulas), 49 → lines drawn by hand 6305 {4 left, 5 right, 6 top, 7 bottom → 6306}
- Store: 1 row headers, 2 column headers {1 index, 2 size, 3 hidden}, 3 tiles 6002, and lists 6005: 4 texts, 5 styles, 6 formulas, 11 old formats, 12 errors, 13 old merges, 16 old menus, 17 rich texts, 18 rules, 19 comments, 21 controls, 22 formats
- Tile rows {1 row, 3/4 old cells and offsets, 6 cells, 7 offsets (0xffff none), 8 offsets count fours}. Cells: `core/iwa/cell.ts` has the layout of versions 3 to 5; in 154,206 cells no byte was left over
- Table style 6003.11: 1 bands; lines 46–61; which of them are seen 33–44 (`table-look.ts`). Cell style 6004.11: 1 fill, 3 wrap, 8 anchor, 9 padding
- Rules 6010 {2 [{1.1 formula, 2 → cell style, 3 → text style}]}. Menu 6206 {2 items {1 kind, 5.1 text, 4.1 number}}
- Formulas are in postfix order; the nodes are in `sheets/numbers/formula.ts`, functions by number in `functions.ts` (297: a value as text, name unknown). Whole columns mean the body rows only
- Formats: `core/iwa/format.ts`; those that a user made are in type 222

## Keynote, for whoever makes the reader

- Document 1 {2 → show 2}. Show {3 slide tree {2 → nodes 4}, 4 size}. Node 4 {2 → slide 5; 8 or 18 may be "skipped"}
- Slide 5 {1 → style 9 (11.1 background), 5 title, 6 body, 7 drawables, 10 name (of layouts), 17 → the slide that is its layout, 20 slide number, 27 → note 15 {1 → 2001}, 30 object, 31 body paragraph styles, 42 drawables from back to front}
- Placeholder 7 {1 as 2011, 2 kind (1 slide number, 2 title, 3 body, 4 object)}
- Plan: one master, a layout for each layout slide with what is on it but its placeholders, slides with shapes whose looks are all written out

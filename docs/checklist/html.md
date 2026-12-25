# HTML, Markdown and plain text (`src/word/html/`, `src/word/markdown/`, `src/word/text/`)

HTML is read for two reasons: pages that someone opens, and what other programs put on the clipboard. The parser and the reading of style sheets are in `src/core/html/`
for all applications. Markdown and the notes, lists and tables of plain text go by the same code. `[r]`: only read, `[w]`: only written.

How it is tested: `test/html.corpus.ts` writes Word documents of the corpus as HTML (or with `--markdown`) and reads them again, letter by letter with their looks;
`--theirs` reads the HTML that LibreOffice makes of them. `test/markdown.cases.ts` runs the examples of the CommonMark and GitHub specifications,
and `test/word-texts.fuzz.ts --format html|markdown|text` damages files at random.

## The page (`src/core/html/`)

- [x] Tokens and tree after the HTML standard (13.2): tags that are left out, overlapping formatting, what does not belong in a table, entities, comments, scripts, SVG and MathML
- [-] Frames, templates, and what the standard does with forms in forms: nothing to a document
- [x] Encoding by BOM, `meta`, and else worked out. MHT archives with their pictures. The head that the Windows clipboard puts first
- [x] Very deep, very long and damaged pages take no more than their time, also where a selector looks at thousands of elements beside each other
- [x] Style sheets: cascade with specificity and `!important`, inheritance, `style`, the attributes of old HTML, variables, short forms, `@media` for screens, `@page`
- [x] Selectors: elements, classes, ids, attributes, all combinators, `:not`, `:is`, `:nth-…`, `:first-…`, `:root`, `:empty`, `:link`
- [-] `calc()` and its like, `:has`, `::before` and `::after`, style sheets elsewhere (`@import`, `<link>`): nothing is fetched

## Reading HTML

- [x] Paragraphs, headings, quotations, preformatted text, lines across the page, line and page breaks, white space as browsers treat it
- [x] Characters: fonts, sizes, colors, bold and so on, underlines and their styles, spacing, capitals, sub- and superscript, highlighting, language, direction
- [x] Blocks: indents, spacing that meets, alignment, line spacing, borders, shading, keeping together. What is around several paragraphs is on each
- [x] Lists: numbers of all kinds, start, values, reversed, signs given as text (`'Article 2. '`, `'第三章'`) with the number that is in them, lists in lists, items that are further in than others. Numbers look like their item
- [x] Tables: cells over several columns and rows, widths, borders, padding, head rows, captions, tables in tables, tables beside text
- [x] Links and the places they lead to, pictures (`data:`, of the archive, SVG), floating pictures, ruby, MathML, check boxes
- [x] Footnotes: Word's, LibreOffice's, and those of the web (`role="doc-noteref"` or a list of notes at the end)
- [~] Pictures elsewhere: their address is kept, they are not fetched
- [-] Positioned and flowing layout (`position`, flex, grid, columns of blocks): their text comes one after the other

From other programs:

- [x] Word: styles from its style sheet, lists by `mso-list`, tabs, fields, tracked changes, comments, notes, sections with headers and footers, page numbers
- [x] Google Docs: the bold element around everything, lists with their levels, headings
- [x] LibreOffice: notes, page styles, tables
- [x] PowerPoint: the signs and numbers of its lists, which it has as text
- [x] Google Sheets, Excel: lines around cells by the `border` of a table that has none itself, empty cells as high as others
- [x] Copies from browsers, where each piece has all of its formatting: what a style says already is left out
- [~] VML that Word writes for shapes: the picture for other programs is taken

## Writing HTML

- [x] A whole page with its pictures inside, or a piece for the clipboard; elements say what things are, inline styles only what differs from around
- [x] Headings, lists, quotations, code, tables with `scope` and `colgroup`, links, notes with ARIA roles, ruby, MathML, direction, language, descriptions of pictures
- [x] Numbers that HTML does not know are given as text (`list-style-type:'Article I. '`), with room for them
- [x] Shapes and charts painted as SVG if fonts are given, with their text also as text
- [x] `plain`: only elements, for programs that have looks of their own; Markdown is made of this
- [-] Comments, headers and footers, sections, content controls, how fields are computed: left out, of which the writer warns
- [x] A paragraph has the look that most of its text has, and the number of an item that of its first paragraph
- [x] Borders stand out of the text, as in a document; one box around paragraphs that have the same, with what hangs out of them inside
- [-] Text beside a table or a frame that is placed on the page stands where it is anchored

## Markdown

- [x] Reading by CommonMark 0.31: all 652 examples of the specification
- [x] GitHub's tables, task lists, strikethrough, plain addresses, footnotes, and tags that are made harmless: all 22 examples
- [x] Front matter with title, author and so on `[r]`
- [x] Writing: headings, emphasis, code, links, pictures, lists, quotations with lists in them, tables, notes, rules; signs in the text are escaped where they would mean something, also beside marks
- [x] A table with only one row has an empty head; else its first row is the head, which every table has in Markdown
- [x] Tables with spanning cells or blocks in them are written as HTML, which Markdown allows
- [~] Letters and Roman numbers of lists become numbers
- [~] Equations are written as MathML, which Markdown allows and not every reader shows. Those between dollar signs are read as text: no specification has them

## Plain text

- [x] Encodings: BOM, UTF-8 if it is valid, UTF-16 by its zeros, and else the likely old one; or the one that is asked for
- [x] All line ends; a form feed is a page break
- [x] Lines that were broken to fit a width are put together again, if asked for `[r]`
- [x] Writing: numbers of lists, tables drawn with lines, notes at the end, line ends and encoding as asked for, warnings for what is lost
- [~] Tables wider than the page wrap in their cells; a table of thirty columns is wider than the page still

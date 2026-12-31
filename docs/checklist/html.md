# HTML, Markdown and plain text (`src/word/html/`, `src/word/markdown/`, `src/word/text/`)

HTML is read for two reasons: pages that someone opens, and what other programs put on the clipboard. The parser and the reading of style sheets are in `src/core/html/`
for all applications. Markdown and the notes, lists and tables of plain text go by the same code. `[r]`: only read, `[w]`: only written.

How it is tested: `test/html.corpus.ts` writes Word documents of the corpus as HTML (or with `--markdown`) and reads them again, letter by letter with their looks;
`--theirs` reads the HTML that LibreOffice makes of them. `test/markdown.cases.ts` runs the examples of the CommonMark and GitHub specifications,
and `test/word-texts.fuzz.ts --format html|markdown|text` damages files at random. `test/patterns.ts` looks for regular expressions that a hostile file could keep busy. `test/html.browser.ts <directory>` shows real pages in Chromium
before and after they went through a document, and compares where each letter stands and how it looks.
`test/pasted/` has what other programs put on the clipboard, and what comes of it in a document, a sheet and a slide; `node test/pasted.browser.ts test/pasted/files [--dark]` shows each beside
the page in Chromium. `test/pasted.strict.ts` lets Chromium parse what we write: there has to be nothing that it mends.

## The page (`src/core/html/`)

- [x] Tokens and tree after the HTML standard (13.2): tags that are left out, overlapping formatting, what does not belong in a table, entities, comments, scripts, SVG and MathML
- [x] Pages without a doctype are shown the old way: a table takes nothing of what is around it, and may be in a paragraph
- [-] Frames, templates, and what the standard does with forms in forms: nothing to a document
- [x] Encoding by BOM, `meta`, and else worked out. MHT archives and mails with their pictures. The head that the Windows clipboard puts first
- [x] Very deep, very long and damaged pages take no more than their time, also where a selector looks at thousands of elements beside each other
- [x] Style sheets: cascade with specificity and `!important`, inheritance, `style`, the attributes of old HTML, variables, short forms, `@media` for screens, `@page`; what is not valid counts for nothing, as in browsers
- [x] Selectors: elements, classes, ids, attributes, all combinators, `:not`, `:is`, `:nth-…`, `:first-…`, `:root`, `:empty`, `:link`
- [x] Lengths in all units, `calc()`, `min()`, `max()`, `clamp()`; colors as names, `rgb()`, `hsl()`, `hwb()`, `lab()`, `lch()`, `oklab()`, `oklch()` and `color()`, the same as Chromium's
- [-] `color-mix()`, `:has`, `::before` and `::after`, style sheets elsewhere (`@import`, `<link>`): nothing is fetched

## Reading HTML

- [x] Paragraphs, headings, quotations, preformatted text, lines across the page, line and page breaks, white space as browsers treat it
- [x] Characters: fonts, sizes, colors, bold and so on, underlines and their styles, spacing, capitals, sub- and superscript, highlighting, language, direction
- [x] Hebrew, Arabic, Thai and the like get the marks that Word knows them by, with the signs and digits in them; without, Word 2021 has `(12)!` at the wrong end. So do Markdown, EPUB and plain text
- [x] Blocks: indents, spacing that meets, alignment, line spacing, borders, shading, keeping together. What is around several paragraphs is on each
- [x] CSS `widows` and `orphans` are counted separately when printing. A single line may stand alone where Word or Writer allows it.
- [x] Lists: numbers of all kinds, start, values, reversed, signs given as text (`'Article 2. '`, `'第三章'`) with the number that is in them, lists in lists, items that are further in than others. Numbers look like their item
- [x] Tables: cells over several columns and rows, widths, borders, padding, head rows, captions, tables in tables, tables beside text
- [x] Links and the places they lead to, the top of the page (`#`) too; one that may not be followed is text that looks the same. Pictures (`data:`, of the archive, SVG), floating pictures, ruby, MathML, check boxes
- [x] Footnotes: Word's, LibreOffice's, and those of the web (`role="doc-noteref"` or a list of notes at the end)
- [x] Nothing is fetched. Pictures elsewhere keep their address, which the application may ask for. Links to scripts and to pages in themselves (`javascript:`, `data:`) are not read
- [x] Pages of chats and documentation: formulas of KaTeX and MathJax and those between `\(…\)`, code blocks without their buttons, headings and items that are so only by role
- [-] Positioned and flowing layout (`position`, flex, grid, columns of blocks): their text comes one after the other

From other programs:

- [x] Word: styles from its style sheet, lists by `mso-list`, tabs, fields, tracked changes, comments, notes, sections with headers and footers, page numbers.
  Its tables are as wide as their cells from border to border, and its borders stand outside of the text. 69 documents of Word beside what it put on the clipboard for them
  have the same texts, looks, labels, indents and tables; line spacing is rounded in its HTML
- [x] Word on the web: lists by `data-listid` and `data-aria-level`, with the numbers and signs of `data-list-defn-props`; spacing and styles of `data-ccp-props`
- [x] Google Docs: the bold element around everything, lists with their levels, headings
- [x] LibreOffice: notes, page styles, tables
- [x] PowerPoint: the signs and numbers of its lists, which it has as text
- [x] Google Sheets, Excel: lines around cells by the `border` of a table that has none itself, empty cells as high as others
- [x] Copies from browsers, where each piece has all of its formatting: what a style says already is left out
- [~] VML that Word writes for shapes: the picture for other programs is taken

## Pasting

Into documents, sheets and slides alike, for the shared part is in `src/core/html/`. Samples: Word on Windows, a Mac and the web, Excel on all three, PowerPoint, OneNote, Outlook and Outlook on the web,
Google Docs, Sheets and Slides, LibreOffice, Gmail, Notion, Confluence, Wikipedia, a shop, VS Code, ChatGPT, a PDF reader. Those of Google Sheets and Slides, Excel on a Mac, Outlook,
Gmail, Notion, Confluence, Wikipedia, the shop, ChatGPT and the PDF reader are written after the form that these have, the others are real (`test/pasted/files/SOURCES.txt`).

- [x] The colors that a page has for its text as such stay there (`ground.ts`), so that text from a dark page can be read, and has the color of the text around it, headings that are clearer still and captions of tables too. What stands out keeps its color, and so does what has a ground of its own
- [x] Code keeps its colors with its dark ground in a document; in cells and on slides it has neither
- [x] Boxes to tick off, of forms, Google Docs, GitHub and Notion, are `☐` and `☒` before the text (`boxes.ts`)
- [x] Headings, lists of several levels that go on counting, tables with merged cells, captions, links and pictures, without empty lines that nobody has copied
- [x] In a sheet: columns as wide as what is in them, if nobody has sized them; rows as high as their pictures; lists indented; values and formats as Excel, Google Sheets and Calc say them
- [x] On a slide: the look of the slide, unless the other one is asked for
- [x] A picture that is copied in a browser is the picture, not the page beside it that says where it is
- [x] Pictures of which a page only has the address are fetched if the application lets them be (`picture` of the inputs), for whoever has them learns of it. All of them together have 15 seconds
- [-] Formulas in the cells of a page: they would mean other cells, or fetch something
- [-] Numbers of lists in a sheet (HTML's own, which are no text there): only their levels are seen

What we put there ourselves (`test/pasted.strict.ts`, and LibreOffice by its converter):

- [x] Items of lists say to Word which level of which list they are (`mso-list`, `@list`), so that `1.1` and `(a)` stay numbers there. LibreOffice has them from the RTF
- [x] Cells say what they hold to Excel (`x:num`, `mso-number-format`), Google Sheets (`data-sheets-value`, `data-sheets-numberformat`) and Calc (`sdval`, `sdnum`). Calc takes numbers, dates, percentages, truth values and text of digits as such
- [-] `docs-internal-guid`: it says that Google Docs has written something, which is not so, and makes neither lists nor cells of anything
- [-] Formulas for Google Sheets: they would mean other cells where they are pasted

## Writing HTML

- [x] A whole page with its pictures inside, or a piece for the clipboard; elements say what things are
- [x] A page (`for: 'page'`, as usual) has rules for its elements, classes with the names of the document's styles, and classes for what differs (`src/core/html/classes.ts`); nothing in it is only for Word
- [x] A mail (`for: 'mail'`): each element has its own look, the text stands in a table as wide as a page, lists are indented by their margin, tables and pictures have attributes, formulas are text. Outlook lays out as Word does; seen in Chromium only
- [x] The clipboard: each element has its own look, but only what differs from around
- [x] Headings, lists, quotations, code, tables with `scope` and `colgroup`, links, notes with ARIA roles, ruby, MathML, direction, language, descriptions of pictures
- [x] Numbers that HTML does not know are given as text (`list-style-type:'Article I. '`), with room for them
- [x] Shapes and charts painted as SVG if fonts are given, with their text also as text
- [x] Nothing of a document gets out as a script, an event, an address that runs or loads something, or out of its attribute: `src/word/markdown/harmless.test.ts` puts harm into every text, name and address. Pictures elsewhere are named (`data-src`), and shown only if asked for (`linked`)
- [x] Formulas as MathML, as LaTeX between dollar signs (`formulas: 'latex'`), or as one types them (`'text'`)
- [x] `plain`: only elements, for programs that have looks of their own; Markdown is made of this
- [-] Comments, headers and footers, sections, content controls, how fields are computed, hidden text: left out, of which the writer warns
- [x] A paragraph has the look that most of its text has, and the number of an item that of its first paragraph
- [x] Borders stand out of the text, as in a document; one box around paragraphs that have the same, with what hangs out of them inside
- [-] Text beside a table or a frame that is placed on the page stands where it is anchored

## Markdown

The dialect is CommonMark 0.31 with what GitHub adds to it: tables, task lists, strikethrough, footnotes, plain addresses, and formulas between dollar signs, which
its specification does not have but its pages do. Front matter is read too. Of the older GitHub specification (0.29) only the examples of its extensions are run, for CommonMark has corrected others since.

- [x] Reading by CommonMark 0.31: all 652 examples of the specification
- [x] GitHub's tables, task lists, strikethrough, plain addresses, footnotes, and tags that are made harmless: all 22 examples
- [x] Front matter with title, author and so on, also lists and text over several lines; written if asked for (`frontMatter`)
- [x] Formulas: `$…$`, `` $`…`$ ``, `$$…$$` and blocks of `math`; a dollar sign that could begin one is escaped
- [x] Writing: headings, emphasis, code, links, pictures, lists, quotations with lists in them, tables, notes, rules; signs in the text are escaped where they would mean something, also beside marks
- [x] A table with only one row has an empty head; else its first row is the head, which every table has in Markdown
- [x] Tables with spanning cells or blocks in them are written as HTML, which Markdown allows; cells with notes or formulas are Markdown in it, between empty lines
- [~] Letters and Roman numbers of lists become numbers
- [-] Colors, fonts, alignment, underlines other than as `<ins>`: Markdown has no word for them

## Plain text

- [x] Encodings: BOM, UTF-8 if it is valid, UTF-16 by its zeros, and else the likely old one; or the one that is asked for
- [x] All line ends; a form feed is a page break
- [x] Lines that were broken to fit a width are put together again, if asked for `[r]`
- [x] Writing: numbers of lists, tables drawn with lines, notes at the end, line ends and encoding as asked for, warnings for what is lost
- [~] Tables wider than the page wrap in their cells; a table of thirty columns is wider than the page still

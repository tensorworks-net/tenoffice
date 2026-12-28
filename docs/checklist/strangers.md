# Files that are damaged or mean harm

What must hold, the limits and what is left for the application: "Files from strangers" in docs/architecture.md.

## Damage (`tools/fuzz.ts`)

Bytes flipped, numbers made huge or negative, parts cut off or gone, records doubled, elements nested or repeated; then read, laid out, painted, drawn as SVG and
PDF, written in two formats and read again.

- [x] docx, xlsx, pptx (transitional, strict, flat), doc, xls, ppt, xlsb, odt, ods, odp (and flat), rtf, html, mht, markdown, csv, tsv, prn, slk, dif, dbf, eth, Lotus 1-2-3, Quattro Pro, SpreadsheetML 2003, WordprocessingML 2003
- [x] `--parts`: only pictures, metafiles, fonts, equations, charts, themes or embedded objects within them
- [x] What went wrong is a test beside the code, with a file that the test makes itself
- [~] Only files up to 60 KB are damaged. Large ones go through as they are (`--whole`)

## Bombs (`tools/fuzz/bombs.ts`, `test/hostile.test.ts`)

- [x] Zip: too much of everything, entries in the place of others (compressed or not), archives in archives; streams of a compound file in one place
- [x] One slide, sheet, chart, header or embedded document that is there once and used 3000 times; pictures of old binary files that lie in one another; passwords
  with a billion rounds (`core/package/room.ts`, `crypto/odf.ts`)
- [x] XML: entities (never expanded), depth, a million attributes, twenty thousand namespaces, a text of 20 MB
- [x] Pictures of 60,000 × 60,000 in PNG, JPEG, GIF, BMP, TIFF and SVG; SVG that uses itself; shadows as large as the earth
- [x] Styles, lists, fields, notes, names and groups that contain themselves or are thousands deep; numbers of pages, columns, rows, tabs, spaces as large as they can be;
  lengths of 1e300 and below zero in xlsx, odt and HTML
- [x] Sheets: a million merged ranges, repeated rows and columns, formulas 10,000 deep, in circles, for the whole sheet; a chart with four billion points
- [x] Lists longer than there can be arguments of a function (`--lists`)
- [~] In proportion to what is really in the file it still takes seconds: a table of 50,000 rows, 500,000 merged ranges, 20,000 shapes on slides (in ppt,
  where each has a package of its own, a millisecond each)
- [~] 20,000 formulas that each add up what is larger than something in 20,000 cells take a minute. Calculating works in steps, and the application can stop
- [x] Regular expressions: none takes longer than in proportion to the text (`test/patterns.test.ts`)
- [x] Markdown of 50,000 dollar signs, addresses, brackets or pieces, read and written
- [x] What real documents read more than once is at most an eighth of what is allowed (9811 of up to 500 KB)

## Names

- [x] `__proto__`, `constructor`, `toString`, `hasOwnProperty` … as the name of a style, font, sheet, defined name, bookmark, property and shape, in every format that is
  written (`test/names.test.ts`); in changes of others (`core/edit`)
- [x] What a page puts on the clipboard as a copy of ours is checked like the changes of others (slides, word); sheets have no format of their own there
- [x] A test that finds new places (`test/entries.test.ts`): look-ups, `in` and `Object.assign` with names

## What runs or calls home

- [x] Links in HTML, SVG and PDF (`core/links.ts`); pictures that are elsewhere are not fetched unless the application asks for it (`linked`)
- [x] Markup, addresses and style rules in every text and name of a document: `test/harmless.test.ts`, and in Chromium `test/harmless.browser.ts`
- [x] Macros stay out of docx, xlsx and pptx; WEBSERVICE, RTD, DDE and IMAGE fetch nothing
- [x] CSV: `guarded` puts an apostrophe before what Excel would take for a formula. Not the default
- [x] The same in Firefox and WebKit (`--browser firefox`, `--browser webkit`): 129 documents shown in 854 ways, nothing ran, nothing was fetched
- [ ] The readers of EPUB, Pages and Numbers are not in `tools/fuzz.ts` and the bombs yet
- [-] The links in the documents themselves stay as they are: an application asks `safeLink` before it opens one

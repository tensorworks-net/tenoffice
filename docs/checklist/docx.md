# Word files, styles and fields (`word/docx`, `word/wordml`, `word/resolve`, `word/fields`), and making documents

ECMA-376 part 1 §17 with Microsoft's additions ([MS-DOCX]), as Word does it according to [MS-OI29500]. Read, written and read again by
`test/docx.corpus.ts`; checked against the schemas by `test/docx.validate.py`; looked at through LibreOffice, before and after, by
`test/docx-looks.corpus.ts`; fields against their saved results by `test/fields.corpus.ts`; and what the reader makes of files that are not as
they should be against what Word 365 wrote after opening them, 372 pairs of which 309 are the same, by
`test/docx-word.corpus.ts`.

## Making documents (`word/index.ts`)

- [x] `createDocument` with paragraphs, headings, runs, links, bookmarks, lists, tables, pictures, captions, notes, fields, contents, citations, sections, headers
  and footers as plain data (`content.ts`). Styles and lists that are named come along by themselves, and look as in Word 365: compared with the styles
  of the corpus's files, the table styles exactly
- [x] Six documents as somebody would write them who has only the public entry points: `examples/word/` (letter, invoice, report, newsletter, form, mail merge).
  `test/examples.test.ts` makes them and reads them again; valid by the schemas, and looked at here and in LibreOffice
- [x] Forms: `control` makes places to fill in, `fillForm` fills them in by name, `formValues` reads what is in them, also in older form fields and in
  controls around cells
- [x] `mailMerge`: a document for every row. MERGEFIELD, ADDRESSBLOCK, GREETINGLINE, MERGEREC, MERGESEQ, NEXT, NEXTIF, SKIPIF, SET, ASK, FILLIN; lines that are
  left empty go; `joinDocuments` puts the letters into one file
- [-] Merges that make a directory (all rows in one text), and the data source that a template is connected with: the rows are given

## The page for trying it (`examples/svelte`, tried by `test/svelte.browser.ts` in Chromium, Firefox and WebKit, and as on a phone)

- [x] Any file is opened, looked at, written in, saved in any format and taken back, for all three applications; long documents by `ScrolledPages` of `word/input`
- [~] Ctrl+End in a document of 3,000 pages took 5 to 20 s in the three browsers: `ScrolledPages.update` passed over a caret that moved without a change, and
  the field for the keys then had all pages laid out to know its line. Corrected; without a browser it takes 0.1 s now. In a browser not measured again
- [x] On a phone's screen (390 px) with fingers and the keyboard, in Chromium: all three applications. A sheet goes on under a pointer that is held past its edge
- [ ] After the last changes not tried again: Firefox (there the start knob of a selection and pasting at the end had failed) and WebKit, SvelteKit's `dev`,
  and `npm start` in a copy of the repository.
- [x] GemBox LargeDocument.docx (12,566,833 words) yielded all 18,473 pages in Node with Windows line measures. On server2, reading and
  painting the first page took 1.8 CPU seconds, jumping near the end 11 ms and laying out the whole document 33 seconds including the read.
  Looking up 4,000 page numbers took 14 ms after indexing the laid pages by block.
- [x] Scrolling to both ends of GemBox's file and a generated 18,473-page book, going by page, moving the caret and hitting page
  coordinates in Chromium, Firefox and WebKit. Firefox gave the full stack zero height. `ScrolledPages` now keeps the pages
  around the window at full scale and compresses distant space when the stack exceeds 16 million CSS pixels.

## Files

- [x] docx, docm, dotx, dotm: read and written. Macros are kept in docm and dotm, and left out of the others
- [x] Strict files (ISO 29500) are read. They are written as transitional ones
- [x] Flat OPC (one XML file with all parts), read and written
- [x] Word 2003 XML (`w:wordDocument`), read. `[-]` written: Word itself offers it only for old programs
- [x] Files with a password are opened and saved with it
- [x] Custom XML, glossary, macros, key maps, web extensions and people are kept with the parts they refer to.
- [x] When the main document is elsewhere, custom XML at `/word/document.xml` or `/word/Styles.xml` gets a free
  name and keeps its relationships. Checked through two saves of 32 generated packages, including changes of case.
- [x] A private part can refer back to the main document and to the custom XML separately. In two generated files
  both links kept their targets and IDs through two saves. All four outputs passed `test/docx.validate.py`,
  and Word opened each with the original body and custom XML.
- [x] Damaged parts beside the text are read as far as they are whole, with a warning; if the text itself is damaged there is an error. For styles and
  relationships Word was seen to do the same; what it does with comments, notes and headers is not known
- [x] Files that break the rules are read as Word reads them: unknown elements passed over but not what is in them, breaks and text outside of runs, properties
  and sections said twice, choices between rows and cells, any root for the text, names of colors, words that Word does not know, damaged relationships,
  parts that are there twice, no styles or defaults at all (Word's present ones count), no lists (Word's default list counts)
- [-] Text that such files have within paragraph properties, or in a second `w:txbxContent` of a shape, and passing over styles whose root is of a
  foreign namespace, as Word does: no program is known to write that
- [x] A picture that is damaged is missing, with a warning, and no reason to refuse the file
- [x] All 9,605 files of the corpus (in five parts, `test/docx.corpus.ts --part 0/5`): none crashes, 150 are refused (passwords, no document in them) and
  9,431 are the same when read again. 24 are not: ids made anew for inserted files and copies of pictures, colors that Word has no name for, and files
  that were damaged on purpose
- [x] Damaged XML, with anything missing, doubled or out of place, is read without a crash and is stable from then on (`fuzz.test.ts`, 2,000 files)
- [x] Markup compatibility: the choice that is understood, by its namespace and not by its prefix; the others are kept beside it
- [x] Documents that come from other formats: sides of the page, hairlines, highlights of any color and note positions are written the nearest way Word has,
  and what was kept of the other format stays out (`test/docx.corpus.ts --from doc`, rtf, odt, html)
- [x] Core, application and custom properties (shared: `core/document/ooxml-properties.ts`)
- [-] Digital signatures: any change breaks them, so they are left out
- [x] `test/docx-strict.corpus.ts` checks the schemas and Word's extra rules against each original. On 2026-12-31 the default
  1,000-file run produced 988 documents with no new complaints (398 docx, 249 doc, 191 odt, 150 rtf), 12 refusals and no crashes.
- [x] In the Apache OpenOffice archive, all 2,431 readable Word and Writer files passed those checks. Seven damaged ODTs were refused.
  Four examples protected by passwords were checked separately with the supplied passwords. Two `Meloman` manuals used ten list overrides
  where Word accepts nine. Five French guides linked images in `vnd.sun.star.pkg` archives whose names need escaped colons.
- [-] Numbers of editing sessions (`w:rsid…`), paragraph ids and the document id: Word makes new ones

## Against Word's own PDFs (`tools/compare/run.ts --word`, 240 documents)

- [~] 77.8 of 100 on 2026-12-26 at 04:53, after 69.8 the evening before. Not measured since: boxes of web pages, the look of inserted documents, CR and LF in
  inserted text. Against LibreOffice it was 82.2 the evening before (199 of `--sample 200 --format docx`), and has not been measured since. The worst, by cause:
  - tracked changes: Word prints balloons beside a smaller page (`word-stops-tracked*`, `word-tracked-*`, `watertight-markup`, some ten at 8 to 16). Another view
  - fonts that stand in for others, and their widths (`word-*widths`, `more-widths`). Six (`word-stops-font-*`) end by the time limit: 270 pages in 15 s and slower
  - layout: East Asian punctuation set closer (`compress2`, `compress-kana2`), booklets, `top-spacing3`, `table-widths`
  - `59708.docx`: everything 11 pt higher than in LibreOffice, not looked into

## Speed

Time of the processor on a server that was busy with other work, so rather less elsewhere:

- [x] 872 pages (`handbook-872p.docx`, 5.5 MB of XML): 0.6 s to read, of which half is the XML; 0.5 s to write. 400 pages with many pictures the same
- [x] Of 9,400 files of the corpus 10 take more than a second to read. They have 9 to 91 MB of XML
- [x] Pictures and fonts that have not been changed are not compressed again when a document is saved (`core/package/zip.ts`): 7 MB of fonts took 2.7 s, now 0.1 s
- [x] 500 letters of a mail merge: 2.3 s; a form with 1,500 places to fill in: 0.6 s

## Text (§17.3)

- [x] Closing markers following the last paragraph inside a content control no longer cause a second
  paragraph on save. Word 2021 confirmed the counts, text and bookmarks in the body and a table cell.
- [x] Paragraphs with all of `w:pPr`: indents (also in characters), spacing (also in lines), tabs, borders, shading, frames and drop caps, outline level…
- [x] An invalid outline level leaves the inherited heading level intact. Level nine explicitly selects body text (`tdf143692_outlineLevelTortureTest.docx`).
- [x] `w:suppressOverlap` keeps frames apart. A paragraph can clear the setting and still inherit its frame. Word 2021 starts a new frame where the setting changes.
- [x] A frame without `w:vAnchor` takes its alignment or vertical offset from the margin, despite [MS-OI29500] 2.1.43.
  In 28 tests of vertical position in Word 2021 the frames with the anchor omitted were at the same height as those with
  `w:vAnchor="margin"`, including the bottom alignment of Envelope Address. A zero or absent offset without alignment
  places the frame at the paragraph, even with a page anchor. Word stores distances with one twip added,
  writing `1` for a position of zero and `-359` for −18 points.
- [~] A frame offset of −1 twip in the model saves as −2 twips because the stored zero means alignment.
- [x] `w:tblGridChange` keeps the previous column widths. Resizing a column records the original grid with the table formatting change. Rejecting it restores the grid
- [x] Runs with all of `w:rPr`: fonts by script, hint, sizes, colors with theme and tint, underlines, highlight, borders, East Asian layout, languages…
- [x] Automatic space that a paragraph only switches off: it has the points of its style (`docx/spacing.ts`)
- [x] Automatic space is switched off only where the paragraph's own styles have it on that side, since LibreOffice then draws lists without any space (0196-docx.docx)
- [x] Word 2010's effects (`w14`): glow, shadow, reflection, outline, fill, 3-D, ligatures, number forms and spacing, stylistic sets
- [x] Breaks of all kinds, tabs, positioned tabs, soft and hard hyphens, symbols with their font
- [x] Text with its direction set by hand (`w:dir`, `w:bdo`), as the characters that mean the same
- [x] Phonetic guides, math (kept as OMML), content parts (ink) with their picture
- [x] Links to addresses and places, around several runs or paragraphs of a field
- [x] Bookmarks (also of columns), permissions, smart tags and custom XML
- [x] Long Writer bookmark names are shortened consistently for DOCX, DOC and RTF. Internal links, formatted buttons, quoted references,
  sequence targets and the ranges of tables of contents and indexes follow the new names. A link into another file keeps its original target.
- [x] Files that are put into the text (`w:altChunk`: HTML, MHT, RTF, plain text, Word documents, one within the other) come in where they belong when the
  file is opened, with their styles, lists, pictures, notes and comments, and are ordinary text from then on (`chunks.ts`). `w:matchSrc` says whose styles
  count. Fonts, sizes and spacing are what Word 365 made of each kind; RTF without any size is 12 pt here and the document's in Word. What cannot be
  read stays as it is, with a warning. All 25 files of the corpus that have any. Plain text has CR and LF for a paragraph each there, as Word does it
- [x] An imported section with a header in the same place as an outer one gets both, with a blank paragraph between them and the outer margins. Later headers keep their section numbers (`word-imported-documents.docx` AC4b and `word-stops-imported.docx` IM1a).
- [x] Boxes of web pages that were pasted (`w:divId`, `w:divs`): paragraphs in one are indented and framed by it, and have that themselves from then on
- [-] Tables in such boxes stand where they would without
- [~] Not known of Word, and decided here: the last section of such a file does not count, those before it do; of two bookmarks with one name the first
  stays; a file at the very end of the text has an empty paragraph after it. What comes in gets new ids each time the file is read
- [x] Imported paragraphs use the host's styles of the same name. Styles unique to the imported file retain their own defaults. With `w:matchSrc`,
  the source defaults apply, but theme fonts and spacing below the last paragraph come from the host. All 1,329 words matched the positions in
  Word's PDFs of `word-imported-documents.docx`, `word-imported-styles.docx` and `word-stops-imported.docx`.
- [x] Sub-documents are kept. `[-]` not read into the text: they are files of their own
- [x] What is not known stays where it was, as `raw`

## Annotations (§17.13)

- [x] Tracked insertions, deletions and moves, of runs, paragraph marks, rows and cells, one within the other
- [x] Tracked changes of the properties of runs, paragraphs, sections, tables, rows and cells, and of numbering
- [x] Comments with initials, answers, resolved state, UTC dates and lasting ids; comments without a range
- [x] Footnotes and endnotes with marks of their own, and the separators where they are not the usual ones
- [x] An unmatched note ID keeps an empty note at that number, even if the notes part is missing. Checked against Word 2021 Open and Repair
  on generated documents matching [tdf#153255](https://bugs.documentfoundation.org/show_bug.cgi?id=153255). Normal open in Word rejected the broken references.
- [x] Footnote and endnote IDs match by decimal value. Duplicate definitions are consumed in order and an omitted ID matches zero.
- [x] A note within a note, a comment or a text box, which other formats have and Word does not: what it says stands in brackets where it was

## Tables (§17.4)

- [~] A row with more than 63 cells wraps onto additional rows when writing DOC or DOCX. This kept all the text
  of `forcepoint92.doc` in reading order. Splitting a row changes layout and may affect vertical merges or table styles.
- [x] Properties of tables, rows and cells, grid, exceptions by row, merges (also the old `w:hMerge`), floating tables, titles
- [x] The end border of a horizontal merge comes from the last cell. The other sides come from the first.
- [x] Content controls around rows and cells
- [x] Tables in tables; every cell ends with a paragraph, as Word demands

## Content controls and forms (§17.5, §17.16)

- [x] Controls around blocks, runs, rows and cells, of all kinds, with binding, lock, placeholder, list, date, checkbox, repeating sections
- [x] On save, control IDs are signed 32-bit numbers. The first control to close keeps a shared ID, so a nested control
  wins over its parent. Repeated or zero IDs get unused numbers without taking a later control’s number.
- [x] An empty placeholder and a negative tab index disappear on save. Repeated gallery settings keep their last values.
- [x] Controls bound to custom XML parts or document properties show what is said there when a file is read, as in Word; a text that has been
  changed is written back there. Paths as Word writes them (names, positions, attributes); with any other the control keeps its text
- [~] Two controls bound to the same place agree again when the file is opened next, not while one of them is edited
- [-] Rich text bound by `w15:dataBinding`, a whole document within the custom XML: kept as it is
- [x] Old form fields: text, checkbox, list, with all of their properties
- [x] Fields, simple and complex, nested, with paragraphs in their code, locked, dirty, with data

## Sections and settings (§17.6, §17.15)

- [x] All of `w:sectPr`; headers and footers, those that are the same as before stay so
- [~] With unequal column widths, Word 2021 writes `-1` for a missing later width and stops printing the section
  at that column. Saving omits the optional unsigned `w:w` attribute to preserve that behavior and all the text.
  Checked on generated two-column files including a separate zero-width case and on the markup of
  [tdf#76683](https://bugs.documentfoundation.org/show_bug.cgi?id=76683).
- [x] Headers and footers from subfolders keep their own parts on saving, even when named like the document, styles or each other apart from case. Checked with a three-section file in Word 2021.
- [x] Settings that change how a document looks or behaves; all others are kept as they are. A file without settings gets none
- [x] What comes from doc, rtf and odt has the flag (`w:useFELayout`) that Word gives its own documents
- [x] Compatibility settings and flags, protection (with its password, kept), document variables
- [x] The older `uiCompat97To2003` setting becomes compatibility mode 11 when enabled and 15 when disabled.
  An explicit mode takes precedence. Checked with Word 2021 on generated files.
- [x] Theme, color map, font table, embedded fonts, which are scrambled in the file and plain in the document

## Styles and lists (§17.7, §17.9)

- [x] Paragraph, character, table (with all conditions) and list styles, latent styles, defaults
- [x] Lists with all properties of levels, overrides, picture bullets, custom formats, links to list styles

## Drawings (§20, VML)

- [x] Pictures, shapes, groups, canvases, charts, diagrams, objects and ink, in the line and anchored, with wrapping and percent sizes
- [x] Word 2021 sizes shapes from the opposite inside and outside margins to those used for their horizontal positions.
  In percentage heights both names use the top margin on odd pages and the bottom on even ones.
- [x] VML (`w:pict`, `w:object`): shapes, text boxes, groups, WordArt, lines across the column, and their place. Compared with the DrawingML twins that
  many files have beside them
- [x] VML that has not been changed is written as it was; changed shapes become DrawingML, and changed objects new VML
- [~] VML text boxes can link to earlier or later boxes by name. Moving a box converts its whole chain to DrawingML.
  Word 2021 also joins text supplied separately in a continuation. These boxes stay separate here so their text survives conversion.
- [x] The picture that Word puts beside a chart of the newer kinds (`cx:chart`) for programs that do not know them, until the chart is changed (`standIn`)
- [-] The copy in VML that Word puts beside each new shape (`mc:Fallback`), for Word 2007 alone: it is read where nothing better is there, but not written
- [x] ActiveX controls and movies are kept with their picture
- [x] Page backgrounds: colors, gradients, patterns, pictures
- [~] A few details of drawings that nothing here has a name for are kept as XML, not modeled

## The cascade (`resolve`, §17.7.2)

- [x] Defaults, table style with conditions and bands, list level, paragraph style chain, character style chain, own properties, in Word's order
- [x] Toggle properties: styles on two levels cancel each other out, own properties do not
- [x] Table styles against the defaults of the document: Word's rule for size and alignment (`overrideTableStyleFontSizeAndJustification`)
- [x] Theme fonts by script and language, theme colors through the color map, tints and shades
- [x] The font for each character: by script, hint and language; complex scripts with their own size and weight. In text that is not marked `w:rtl` or `w:cs`
  Hebrew, Arabic and Thai have the font, size and weight of Latin text, as in Word 2021; in numbers of lists they do not (measured by its PDFs)
- [x] Automatic color: white on dark shading, also that of cells
- [x] Indents of lists between those of the style and the paragraph
- [x] Turning numbering off (`numId` zero) clears inherited start and first-line indents in points or characters. It keeps the end indent.
- [x] Text in a shape has the color of the shape's style (`wps:style`) where nothing else gives it one
- [x] Links in tables of contents and what REF and PAGEREF say do not look like links (`plainLinksOf`), as measured in Word
- [x] The highlighter in a character style does not count, one in a paragraph style does, as in Word
- [x] Results are remembered by identity, so what has not changed is not worked out again

## Numbers of lists

- [x] All values of ST_NumberFormat, and custom formats
- [x] Word restarts numbered lists at the end of their alphabet. Page counters can report an error or show
  nothing at the same value. Checked page numbers, cross-references and list labels against the two
  `word-page-number-formats` PDFs, including Arabic, Chinese, Hebrew, Hindi, Korean, Russian, Thai and Vietnamese.
- [~] For Chicago page numbers Word restarts at 121 and reports an error at 1234. The exact cutoff between
  those cases is unconfirmed. We currently use the alphabetic field limit of 780.
- [x] Levels, restarts, starts and overrides, legal numbering, lists by style, lists that share a definition
- [x] Lists that begin again in each section (`w15:restartNumberingAfterBreak`)
- [x] Paragraphs whose mark is deleted do not count, nor do those that are only the end of a section (five RTF files of Word show it); the numbers go through tables and content controls
- [x] After an edit that changes nothing about the lists the numbers are carried over (10,000 paragraphs: 1 ms); otherwise the text is counted again (50 ms)
- [x] `LISTNUM` in the lists of the document or its own three, by the examples of the standard; `AUTONUM`, `AUTONUMLGL` and `AUTONUMOUT` by headings.
  Word saves no result for these, so the layout shows what `labelsOf` says

## Fields (`fields`, §17.16)

- [x] Instructions: arguments, quotes, switches, fields within fields, comparisons, formulas; errors in bold and in Word's words
- [x] General formats (`\*`), number pictures (`\#`), date pictures (`\@`) in the language of the text
- [x] Document: AUTHOR, TITLE, SUBJECT, KEYWORDS, COMMENTS, LASTSAVEDBY, REVNUM, TEMPLATE, FILENAME, FILESIZE, DOCPROPERTY, DOCVARIABLE, NUMWORDS, NUMCHARS
- [x] Dates: DATE, TIME, CREATEDATE, SAVEDATE, PRINTDATE, also in the Hijri, Saka and Umm-al-Qura calendars (`\h`, `\s`, `\u`)
- [x] Pages: PAGE, NUMPAGES, SECTION, SECTIONPAGES, PAGEREF, from the layout. A new result looks like the old one, or with CHARFORMAT like the
  field itself, both on the page and when it is written into the document
- [x] REF with paragraph numbers (`\n`, `\r`, `\w`, `\d`, `\t`) and above/below (`\p`), checked against some 700 references that Word 365 computed
  and 3,618 results from Word 2021 for mixed lists, punctuation and separators. When refreshed, a reference through a bullet
  keeps it (`A.○1` in Apache OpenOffice’s `CheckCrossReferences.odt`), while a direct reference to a fixed label uses zeroes for the enclosing levels.
- [x] NOTEREF, STYLEREF, SEQ, QUOTE, SET, IF, COMPARE, FILLIN, ASK, MERGEFIELD, MERGEREC, MERGESEQ
- [x] Formulas: operators, functions, cells and ranges of tables, bookmarks, ABOVE, BELOW, LEFT, RIGHT; number formats of the result
- [x] TOC and tables of figures: from headings, styles, outline levels, TC entries, bookmarks; with pages and links
- [x] INDEX: entries, sub-entries, ranges, cross references, headings by letter, columns with the section breaks around them
- [~] SYMBOL is computed, where Word shows the character without storing it
- [x] TOA (tables of authorities) from TA entries: categories, short citations, ranges, passim
- [x] CITATION and BIBLIOGRAPHY from the sources in the document (`bibliography`, the custom XML part `b:Sources`), with all switches: APA as Word does it, by
  the results that files of the corpus have
- [~] MLA, Chicago and IEEE are by the manuals of these styles; only one entry of IEEE could be compared with Word. The words in between
  ("Retrieved from", "edited by") are English. Other styles are kept, and their last result stays
- [x] Contents, PAGEREF and all that needs pages take them as an argument, `paginate`, which `word/layout` has a function for
- [-] INCLUDETEXT, INCLUDEPICTURE, LINK, DDE, DATABASE: they would load other files. The last result stays
- [-] MACROBUTTON, GOTOBUTTON, PRINT, ADVANCE, BARCODE…: nothing to compute

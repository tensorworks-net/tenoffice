# Rich Text Format (`src/word/rtf/`)

After the RTF specification 1.9.1, whose headings are used here. `scanner.ts` cuts a file into tokens, `reader.ts` follows its groups, `words.ts` is the table of
all destinations, and `settle.ts` turns what a file says of each paragraph and run into differences from styles. Formatting is in tables that are used for reading and
writing (`character.ts`, `paragraph.ts`, `section.ts`, `table-props.ts`, `settings.ts`). `[r]`: only read, `[w]`: only written.

RTF is absolute: what a paragraph does not say is not what its style says, but what the file has by default. We follow Word in this, where LibreOffice goes by the style
or by looks of its own for headings.

`readFragment` and `writeFragment` are for the clipboard. How it is tested: `test/rtf.corpus.ts` reads all RTF files of the corpus, writes them again and compares
(`--round`), does the same with DOCX files (`--from docx`), and compares the pages that LibreOffice makes of both files (`--look`). `test/edits-kept.corpus.ts` types into every text
and looks for it after saving. `test/rtf-numbers.ts` compares the numbers of lists with those that the files have saved: 3285 are the same, 60 are not.
`test/word-texts.fuzz.ts` damages real files at random. Files that Word saved say how many pages it made (`\nofpages`): of 154 files we make
as many in 121, LibreOffice in 118.

## Tokens and characters

- [x] Control words, symbols, groups, `\bin`, hexadecimal data, `\*` destinations that are not known; groups, notes, shapes and formulas in each other without end; files that are cut off or damaged; what comes
  after the end of the outermost group is not read, and a destination without a group of its own is passed over
- [x] Character sets: `\ansi`, `\mac`, `\pc`, `\pca`, `\ansicpg`, `\fcharset`, `\cpg`, `\cchs`, also those with two bytes a character, whose second byte may be a brace
- [x] Unicode: `\u` with `\uc`, `\upr`, and letters beyond the first 65536, whose halves may be in two groups; a half without the other shows as an unknown letter
- [x] Symbols of fonts such as Wingdings, and letters that are typed beside them, which stay letters; Word's special characters (dashes, quotes, spaces, marks of direction, optional breaks)
- [x] Breaks: lines, also those that clear what is beside them (`\lbr`), pages, columns, sections
- [x] Word 2021 prints stray C0 control bytes as underscores. A literal tab stays a tab, and quoted line ends begin new paragraphs.
  DEL (U+007F) stays in text and footnotes, including note 176 of LibreOffice 7.3's `forcepoint76-1.rtf`.
- [x] Entries for the index and the table of contents (`\xe`, `\tc`): fields that show nothing. Their text is part of the document as well, unless some of it is hidden with `\v`; 56 files of the corpus have such entries, and headings were missing in many of them
- [-] `\urtf`, `\fromhtml`, `\htmltag`, `\htmlrtf`: Outlook's HTML in RTF is read as the RTF that it is too

## Header

- [x] Font table with character sets, families, alternative names, PANOSE, pitch; theme fonts; code pages of names
- [x] Fonts in the file (`\fontemb` with Embedded OpenType, packed or not). They are written unpacked
- [-] Fonts named as files (`\fontfile`), the file table (`\filetbl`): places on another computer's disk
- [x] Color table with theme colors, tints and shades; the theme and its color mapping
- [x] Default properties `\defchp`, `\defpap`, `\deff`, `\deflang`, `\deflangfe`
- [~] `\adeff`, `\adeflang`, `\stshf…`: not read. They matter to text that has no font of its own, in files without `\defchp`
- [x] Styles: paragraph, character, table (with the parts of a table) and list styles, based on, next, linked, hidden, quick, priority, locked, personal ones for e-mail
- [-] Keys of styles (`\keycode`), latent styles (`\lsd…`), revision save ids (`\rsid…`): bookkeeping of Word's
- [x] Lists: simple, multilevel and hybrid, all number formats, picture bullets, overrides of start and format, list styles; lists that are outside of their table
- [-] A level that begins again only after a certain other one (`w:lvlRestart`): RTF knows only whether it does (`\levelnorestart`)
- [x] Old lists: `\pn` with levels, which look as the section says (`\pnseclvl`), and bullets. What no word says, where a count begins again and whether the numbers above are shown, is taken from
  `\pntext`. Word itself does not look at that: it begins to count anew after every paragraph without a number (asked with 88 lists). A list that has no definition is numbered this way too, or has the number that was saved as text
- [x] `\listtext` for readers that know no lists `[w]`
- [-] Paragraph groups (`\pgptbl`): HTML `div`s that Word keeps for itself
- [x] Tracked changes: inserted, deleted, moved (with author and date), what was changed of characters, paragraphs, sections, tables, rows and cells
- [-] Changes of old paragraph numbers (`\pnr…`, `\dfr…`), merged and split cells (`\clmrgd…`, `\clsplit…`): the model has no place for them
- [x] Who may edit what: `\protusertbl`, `\protstart`, `\protend`

## Document

- [x] Properties: title, author, subject, keywords, dates and so on, properties of one's own with their types, variables, template
- [x] Tabs and line endings in document variables. Word 2021 reads `\tab` and `\par`, though it misreads its own
  `\'0d\'0a` as the letters "da". A Windows line ending survives opening and saving `tdf169298.rtf`.
- [-] Counts of words and pages, minutes of editing, `\hlinkbase`, `\linkval`: counts are worked out where they are needed
- [x] Page, margins, gutter, facing and mirrored pages, notes (place, numbers, separators), hyphenation, default tabs, view and zoom, line breaking rules
- [x] Compatibility options, all those that Word also has in DOCX. Old files say with them how they are to be laid out
- [x] Protection by kind with the hash of its password; background color, gradient and picture
- [~] Read as RTF, not kept: book folding, drawing grid, `\linkstyles`, printing options, write reservation, `\revbar`, saved previews and the like (about 80 words)
- [-] Mail merge (56 words): refers to databases on another computer
- [-] XML namespaces and custom XML tags: their text stays

## Sections, headers

- [x] Kinds of breaks, columns of equal and different widths, line numbers, page numbers, vertical alignment, page borders, direction, line and character grid, notes of a section
- [~] Incomplete column definitions keep valid widths. Word accepts widths from 1 to 31681 twips and gives the first
  column 9360 twips when its width is missing. A later missing width stops printing the rest of the section. The text
  and the omitted width survive RTF and DOCX saves. Other formats can use the fallback width and show the text.
- [x] A footer begun inside an unclosed header takes the text of both. When it ends inside a row, its tables become
  paragraphs, including an empty paragraph after each complete row (Word 2021, `forcepoint-105.rtf`).
- [x] Text before a row mark stays in the row. An extra row mark without cells adds a blank paragraph only
  when a damaged header or footer turns into paragraphs.
- [x] What a group says of a section ends with it, as for characters and paragraphs
- [x] The number of the page at a place of its own (`\pgnx`, `\pgny`, in 206 of 2150 files): a frame in the header, as Word makes it
- [x] A file that ends with `\sect` has no other section after it: the one that ends there is the last, with its headers (350387.rtf)
- [x] Headers and footers of all, first, left and right pages; of one that is given twice the last counts, and one in a note or a shape is none
- [~] The kind of paper, the side of the gutter: a section of ours has them, RTF only the document
- [-] Paper trays (`\binfsxn`, `\binsxn`)

## Paragraphs

- [x] Alignment, indents in points and characters, spacing in points, lines and automatic, line spacing, tabs with leaders, absolute tabs (`\ptablnone` …)
- [x] Keeping together, widows, outline levels, shading and patterns, borders of all kinds, also between paragraphs and beside them
- [x] Frames with place, size and wrapping, drop caps, East Asian rules, direction. A paragraph without the frame that its style has
- [x] Frames that cannot overlap (`\absnoovrlp1`), also on saving. Either of two frames can require this.
- [-] Direction of text in frames (`\frmtx…`), `\sbys`, `\collapsed`, subdocuments, wrapping close to text boxes (`\txbxtw…`): the model has no place for them

## Tables

- [x] Rows, cells, tables in cells, merged across and down, by `\clmgf`/`\clmrg` and by width alone
- [x] In horizontal merges the last cell supplies the end border, even when it has none. Checked in
  30 generated RTF, DOC and DOCX examples in Word 2021, including right-to-left tables.
- [x] In Word 2021 an omitted `\brdrw` means ¾ point (`fdo68779.rtf`). A supplied width is truncated
  to eighths and limited to ¼ through 12 points (`tdf117403.rtf`). Picture borders count whole points.
- [x] A damaged row with more cells than edges keeps the surplus paragraphs in the last declared cell, as in Word 2021.
- [x] Widths, height, alignment, padding, space between cells, borders also diagonal ones, shading, direction and alignment of text, repeated headings, rows that may break
- [x] Table styles with conditional formatting, and which parts of it are used
- [x] Tables beside text, with their distances; tables where rows have different edges
- [x] A cell ending at or before the last edge takes 495 twips by default. The first edge without a number or far beyond
  22 inches takes 360 twips. Both measured in Word 2021. A damaged edge in the header of `forcepoint-105.rtf` no longer
  pushes the body to 20 pages. It has two as in Word, though the text and placement still differ.
- [-] Shading of rows (`\trcbpat`): the model has it for tables and cells only, and Word says it for each cell as well

## Characters

- [x] All of the model that RTF has a word for: 772 words are in our tables, those of paragraphs, sections, tables and the document included
- [x] Text of other scripts: `\ltrch`, `\rtlch`, `\loch`, `\hich`, `\dbch`, with `\af`, `\afs`, `\ab`, `\ai`, `\alang`. `\dbch\f1` says that the text is East Asian, `\dbch\af1` only what
  font such text would have
  In text that is right to left or of a complex script the words with an `a` are about the other scripts, as Word 2021 writes and reads it: `\ltrch\fcs1\af0\afs18\rtlch\fcs0\f4\fs60`
- [-] The other words for them (`\acaps`, `\aul`, `\astrike` …): Word has one setting for all scripts and writes them for completeness
- [-] Moving text (`\animtext`), `\protect`

## In the text

- [x] Bookmarks, also over columns; footnotes and endnotes with marks of their own, the two the other way round in a file with none of `\ftnbj`, `\ftntj`, `\fet1` and `\fet2`, as in Word; index and table of contents entries. A note in a note goes on in the outer one, for documents have no such notes
- [x] Comments with author, initials, date, range and answers
- [-] Whether a comment is resolved: RTF cannot say it, of which the writer warns
- [x] Fields one in the other, with formatting in their code, locked and dirty ones; links, also around fields; form fields
- [x] An orphaned instruction contributes text. When a broken inner field puts a result in the outer instruction
  and there is no outer result, Word displays the instruction and still evaluates any intact nested field.
- [~] SYMBOL fields become the character that they show; EQ fields that are phonetic guides become these, others stay fields
- [x] Phonetic guides, two lines in one, horizontal in vertical, fitted text, emphasis marks
- [x] Pictures: PNG, JPEG, EMF, WMF, DIB, DDB and QuickDraw, cropped and scaled, with looks and descriptions; the older picture beside a newer one; horizontal rules.
  One without `\picwgoal` is as large as it says itself
- [x] Shapes in the line: the result of a `SHAPE` field with a picture after it that keeps the room, as Word writes them (7 of 2074 files); the field and the picture are not
  in the document
- [x] Shapes, groups, connectors, text boxes, WordArt by their Office Art properties, see [office-art.md](office-art.md); old drawing objects (`\do`) `[r]`
- [x] Text boxes connected by `hspNext`, including a final box with no `\shptxt`, with separate chains in headers and the body
- [x] What Office Art cannot say (theme styles, effects, charts, diagrams) is written as DrawingML beside it, as Word does, and read again. Older programs see a shape or
  picture that looks alike
- [x] Objects with their data and picture, in the line or floating, linked ones, controls
- [x] Drawings that are aligned to something also say in numbers where that is, for programs that only go by these `[w]`
- [~] Scaling and cropping of an object (`\objscale…`, `\objcrop…`): taken from its picture
- [-] Objects that are published on a Macintosh (`\pubauto`), callout details of old drawing objects (`\dpco…`)
- [x] Equations (`\mmath`) with their formatting, and the settings of all

## Writing

- [x] A document as Word would open it: all characters in ASCII, code pages for older readers beside Unicode
- [x] One small file for each feature of the model was opened in Word 2021, which was asked for it: of what its own RTF keeps, all is found. Some of what it needs no
  specification says: names in the tables at the start have one letter after each `\uN ` (it counts bytes there), the bottom of a page is `\vertal`, `\psz` belongs to a section,
  a formula on its own line has `\mjc` as a number, paragraphs in cells name their part of the table's style (`\tscfirstrow\yts`)
- [x] Pieces for the clipboard: only the fonts, colors, styles and lists that they need
- [x] Warnings for what is lost: content controls, custom XML, text effects such as a glow, ligatures and other choices of OpenType, resolved comments, title and description
  of tables, hidden rows, languages without a number, page numbers as words
- [~] Borders that are pictures (`\brdrart`): the unit of their width is not checked with Word, nor are their numbers, which are taken to be those of .doc files. In Word's object
  model (`WdPageBorderArt`) they have another order; no RTF file of the corpus has one
- [-] Dates of tracked changes have no seconds and are local times, as the format has it
- [-] Passwords: the format cannot be encrypted

## Different from LibreOffice, on purpose

After the specification and what is known of Word; there was none to try it with. Words for a paragraph that come after its text count (`text\sa180\par`). Headings
have only the space that the file gives them. Old lists (`\pn`) have numbers. Fonts in the file are used. Lines keep to the grid of `\sectlinegrid`. What a paragraph or
run does not say is the default of the file, not that of the style's parent.

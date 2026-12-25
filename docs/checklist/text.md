# The text engine (`core/fonts`, `core/text/layout`, `core/text/unicode`)

Checked by unit tests beside the code, and on the lab machine by

- `test/unicode.corpus.ts`: all of Unicode's own tests
- `test/fonts.corpus.ts`: every font of the lab against HarfBuzz and fontTools; `test/subsets.corpus.ts`: parts of them;
  `test/subsets-drawn.corpus.ts`: PostScript fonts, whole and in part, as Poppler and MuPDF draw them
- `test/fonts-agree.corpus.ts`, `test/canvas-fonts.browser.ts`: a canvas in Node and in Chromium against our own reader
- `test/embedded-fonts.corpus.ts`: every font that comes with a document
- `test/text.corpus.ts`: paragraphs that each show one thing (`test/text.cases.ts`) against LibreOffice, word by word
- `test/text-against-word.corpus.ts`: where lines begin against Word's own marks in files it saved
- `test/text.speed.ts`: 1600 to 4900 paragraphs of some 90 words a second with fonts from files; a keystroke, with drawing and the caret, 0.3 to 0.5 ms (on the lab machine under load)
- `src/core/text/layout/layout.fuzz.test.ts`: random paragraphs (`FUZZ=20000` for more): nothing is lost or on top of each other, the caret finds its way back

## Fonts

- [x] Measuring with a canvas: window, worker, Node. Remembers words
- [~] Whether a browser has a font is found out with Latin letters. One without them has to say its script in its name, as `Noto Sans Thai` does
- [-] Kerning that a browser refuses: it leaves out a damaged `kern` table (Open Sans 1.10), so text there is wider than in the PDF
- [x] Reading files: TrueType, OpenType with CFF, collections, WOFF, EOT, also as PowerPoint packs it (MicroType Express, without the programs for hinting)
- [x] Damaged files: a `FontError`, or the characters and outlines that can be read; never another error, never without end.
  Rules that apply themselves, glyphs made of themselves and the like stop at a limit that no font of the lab reaches
  (`test/fonts.fuzz.ts` damages fonts at random)
- [-] WOFF2: its packing needs a Brotli decoder. The browser reads those itself, PDF needs the TrueType file
- [-] CFF2 and variable fonts at other than their default instance; bitmap and color glyphs (a browser draws them; PDF is without)
- [x] Names in all languages, measures (Windows' and `hhea`), `cmap` formats 0, 4, 6, 12, 13, 14 and symbol fonts
- [x] Kerning from `kern` and `GPOS`, marks on letters and on marks, cursive attachment
- [x] `GSUB`: all types of lookup, with context; features on and off, forms for languages
- [x] Shaping: Latin, Greek, Cyrillic, Hebrew, Arabic (joining, order of marks), Thai, Lao, the scripts of India, Sinhala, Khmer, Burmese; Chinese, Japanese, Korean
- [ ] Tibetan, Javanese and other scripts with rules of their own: letters are set one after the other
- [x] Outlines as paths; smaller files with some of the glyphs, for PDF. Of PostScript fonts only the subroutines that these call: a page of Japanese takes some 20 KB
- [x] Instructions for hinting are left alone: text is placed as if there were none
- [x] What stands in for missing fonts: same widths, then alike, then the kind by name; also for names as programs write them (`Arial Bold`, `OpenSans-Regular`, `Foo;Arial`)
- [x] A heavy one for names that say so (Arial Black, Franklin Gothic Heavy), where LibreOffice takes a regular one
- [~] Hebrew and Arabic letters are as wide as in the font that stands in (Noto Naskh is 14% wider than Arial), not as in Office's
- [x] What a document says about its fonts (`fontsFor(document, fonts)`): alternatives, and what stands in for those; PANOSE, family, pitch, characters. From docx, doc, rtf, odt, ods, odp, pptx, ppt, xlsx, xlsb, xls and SpreadsheetML
- [x] A missing font for Chinese, Japanese or Korean becomes what Windows takes for its characters (SimSun, MS Mincho…), also for Latin letters. LibreOffice takes a Latin font for those
- [x] Fonts that come with a document, from docx, odt, ods, odp, rtf, pptx and ppt: used where the font is missing, read when they are needed. Those that may only be looked at do not go into a PDF
- [x] Written again: to docx, ODF, ppt and pptx (there as Embedded OpenType, which PowerPoint wants). [-] Those that PowerPoint packed do not go into ODF
- [x] The look of a font in DrawingML (`panose`, `pitchFamily`, `charset`) stays with the place that said it, in its own numbers; where nothing was said, nothing is written
- [x] Heights of lines of 91 fonts of Office, and widths of those that nothing replaces exactly, so that pages end where they do in Word
- [~] Fonts that were not at hand to measure (SimHei, KaiTi, FangSong, Batang, Gulim…) are taken to be on the same square as SimSun; none for Meiryo, Yu Mincho, MingLiU, and those for Arabic, Hebrew, Thai: the substitute's heights
- [x] Characters a font lacks come from one for their script, as the fonts beside it have serifs or not
- [x] Symbol, Wingdings 1 to 3, Webdings, Marlett: private codes to Unicode when the font is missing

## Unicode

- [x] Bidirectional text (UAX #9): all of BidiTest and BidiCharacterTest
- [x] Line breaks (UAX #14): all of LineBreakTest. Office departs from it on purpose, see `layout/breaks.ts`
- [x] Breaks as in Word: spaces, hyphens and dashes only in Latin text; kinsoku; Korean at spaces; `wordWrap` off; Thai, Lao, Khmer and Burmese by the browser's dictionary
- [~] `lang` and lists of one's own of characters that may not start or end a line (`noLineBreaksBefore/After`): the standard list is used
- [x] Letters as a reader counts them; words for moving and for a double click
- [x] Which of a style's fonts sets a character, with `hint`, right to left and complex runs
- [x] Hyphenation by Liang's method, with patterns the application brings (TeX's and LibreOffice's files)
- [x] Hyphenation zone and how many lines in a row may end with a hyphen (`hyphenation`); no hyphens in capitals: the function given may leave out words

## Lines

- [x] Words, spaces that hang, words that are too long, no-break space and hyphen, optional hyphens, zero-width space
- [x] Tab stops: start, center, end, decimal (by language), bar; leaders; regular ones; the hanging indent as a stop; beyond the margin; absolute tabs (`w:ptab`)
- [x] Indents, first line, hanging, negative; labels of lists with tab, space or nothing after them, aligned about their place
- [x] Line heights: single, multiple, at least, exactly; as in Word, PowerPoint (1.2 times the size, whatever the font) and Excel; the document grid; more room in fonts of East Asia
- [x] Alignment: start, end, center, justified, distributed, Thai; lines that end in a break
- [x] Justified lines that squeeze their spaces for one more word (Word 2013). The limits are LibreOffice's, tried out, not Word's own
- [-] Kashida in justified Arabic (`lowKashida`…): the spaces are stretched, which Word does too for `both`
- [x] Room between East Asian and Latin letters or digits
- [x] Punctuation of East Asia that gives up its empty half beside other punctuation (`compressPunctuation`), and that hangs in the margin
- [ ] The same at the end of a line, and for kana (`compressPunctuationAndJapaneseKana`)
- [x] Letters moved together by more than they are wide lie on one another, as in PowerPoint
- [x] Superscript and subscript, raised text, letter spacing, scaled letters, small and all capitals by language
- [x] Objects in the line; letters of several sizes aligned at the top, middle, baseline or bottom
- [x] Breaks of line, page and column; laying out only the rest of a paragraph
- [x] Lines around what floats: several stretches on a line, moving down where nothing fits; a tab to a stop beyond it goes on behind it
- [x] Lines with text of both directions; paragraphs from right to left
- [~] The result of a field that stands for one character (`shows`) is not broken across lines
- [x] Text that runs down, with letters of East Asia or all upright
- [ ] Two lines in one and horizontal text within vertical (`w:eastAsianLayout`)
- [-] Fitting a run to a width (`w:fitText`): the application can give `spacing`

## From lines to scenes and back

- [x] Underlines, all of Word's 18 styles, in one height through runs of other sizes; words only; strikes; highlights; borders; emphasis marks; leaders; effects; links
- [x] Caret, offset at a place, selection, moving by letter, word and as seen; in text of both directions
- [x] Text in a box: vertical alignment, columns, spaces, text that runs down or up, stacked, lines from left to right (Mongolian)

## On purpose not as in LibreOffice

- A tab before a word that does not fit stays in its line, as in Word
- Text about a centered tab moves back from the margin, as in Word
- `distribute` spreads letters too, as in Word
- Addresses are not broken after `/` and `?` in documents of Office; they are in ODF

# The text engine (`core/fonts`, `core/text/layout`, `core/text/unicode`)

Checked by unit tests beside the code, and on the lab machine by

- `test/unicode.corpus.ts`: all of Unicode's own tests
- `test/fonts.corpus.ts`: every font of the lab against HarfBuzz and fontTools; `test/subsets.corpus.ts`: parts of them;
  `test/subsets-drawn.corpus.ts`: PostScript fonts, whole and in part, as Poppler and MuPDF draw them
- `test/shaping.reference.ts`: words of 11 scripts against HarfBuzz
- `test/font-pack.test.ts`, `test/web-fonts.browser.ts`, `test/web-fonts.corpus.ts`: the tool that makes fonts for the web, what Chromium draws with them, and what documents load
- `test/fonts-agree.corpus.ts`, `test/canvas-fonts.browser.ts`: a canvas in Node and in Chromium against our own reader
- `test/canvas-lines.browser.ts`: whether the lines of 130 Word documents begin in Chromium, Firefox and WebKit, by their own fonts, where they do with the same fonts from files; `test/slow-line.browser.ts`: when a document can be read over a slow line
- `test/embedded-fonts.corpus.ts`: every font that comes with a document
- `test/text.corpus.ts`: paragraphs that each show one thing (`test/text.cases.ts`) against LibreOffice, word by word
- `test/text-against-word.corpus.ts`: where lines begin against Word's own marks in files it saved: 610 of 649 within paragraphs do (17 of 23 with East Asian text). Of the 39 others 23 would not begin there if our letters were 2% wider or narrower either, so the mark is older than the text or made by hand; text measured in dots of a printer, as old versions of Word did, comes nowhere nearer
- Over all lines of Word's 240 PDFs that end elsewhere no rule for Latin text was found wrong but one: kerning in fonts that something else stands in for. The rest is Arabic widths, fonts that the lab does not have, East Asian text, formulas, and what floats
- `tools/compare/run.ts --word` and `tools/compare/lines.ts --word`: some 240 trial documents against the PDFs that Word itself made of them, page by page and line by line. They were saved by Word for Mac, which takes the heights of lines from other numbers of a font than Word for Windows in a few (Corbel 1.207 of the size for 1.221, Book Antiqua 1.206 for 1.243): ours are those of Windows
- `tools/corpus/scripts.ts`: which documents of the corpus are written in what, and have ruby, emphasis marks, grids or vertical text; `tools/compare/run.ts --written arabic` compares those with LibreOffice. Of 44,649 up to 500 KB: Chinese 128, Japanese 63, Khmer 52, Korean 28, Arabic 15, Hebrew 13, Thai 6, Persian 5, Ethiopic 1, none in a script of India or in Urdu; 355 have vertical text (141 of them .ppt, whose masters have some), 42 ruby, 24 emphasis marks, 722 a grid
- `test/text.speed.ts`: 1600 to 4900 paragraphs of some 90 words a second with fonts from files; a keystroke, with drawing and the caret, 0.3 to 0.5 ms (on the lab machine under load)
- `src/core/text/layout/layout.fuzz.test.ts`: random paragraphs (`FUZZ=20000` for more): nothing is lost or on top of each other, the caret finds its way back

## Fonts

- [x] Measuring with a canvas: window, worker, Node. Remembers words
- [x] Lines end with the browser's own fonts where they do with the same fonts from files: of 20,655 lines in 130 Word documents all in WebKit, all in Chromium (two documents crashed its page in the last run, but not in the one before), 99.74% in Firefox, whose widths are up to 0.02% different; as many pages in each. What differed most was the room between lines, which a canvas does not tell: that of the usual fonts of Linux is in a table. Letters that Firefox and WebKit join though they should not are measured and drawn apart
- [~] Of 13,393 words some 10 are not as wide: signs that the browser takes from another font than we do (∈, ⋅, ∗)
- [~] Whether a browser has a font is found out with Latin letters. One without them has to say its script in its name, as `Noto Sans Thai` does
- [-] Kerning that a browser refuses: it leaves out a damaged `kern` table (Open Sans 1.10), so text there is wider than in the PDF
- [x] Reading files: TrueType, OpenType with CFF, collections, WOFF, EOT, also as PowerPoint packs it (MicroType Express, without the programs for hinting)
- [x] Damaged files: a `FontError`, or the characters and outlines that can be read; never another error, never without end.
  Rules that apply themselves, glyphs made of themselves and the like stop at a limit that no font of the lab reaches
  (`test/fonts.fuzz.ts` damages fonts at random)
- [-] WOFF2: its packing needs a Brotli decoder, 60 KB with its dictionary. The browser reads those itself, PDF needs the font. Without the instructions for hinting WOFF is as small as it has to be (below)
- [-] CFF2 and variable fonts at other than their default instance; bitmap and color glyphs (a browser draws them; PDF is without)
- [x] Names in all languages, measures (Windows' and `hhea`), `cmap` formats 0, 4, 6, 12, 13, 14 and symbol fonts
- [x] Kerning from `kern` and `GPOS`, marks on letters and on marks, cursive attachment
- [x] `GSUB`: all types of lookup, with context; features on and off, forms for languages
- [x] Shaping: Latin, Greek, Cyrillic, Hebrew, Arabic (joining, order of marks), Thai, Lao, the scripts of India, Sinhala, Khmer, Burmese; Chinese, Japanese, Korean
- [x] Tibetan, Javanese, Balinese, Sundanese, Cham, Buginese
- [ ] Tai Tham, Lepcha, Meetei Mayek and other scripts with rules of their own: letters are set one after the other
- [x] A letter that the font has only in parts (š as s and its accent) is put together from them, as browsers do, before another font is taken
- [x] Outlines as paths; smaller files with some of the glyphs, for PDF. Of PostScript fonts only the subroutines that these call: a page of Japanese takes some 20 KB
- [x] Instructions for hinting are left alone: text is placed as if there were none
- [x] What stands in for missing fonts: same widths, then alike, then the kind by name; also for names as programs write them (`Arial Bold`, `OpenSans-Regular`, `Foo;Arial`)
- [x] A heavy one for names that say so (Arial Black, Franklin Gothic Heavy), where LibreOffice takes a regular one
- [x] Hebrew, Arabic and Thai letters are as wide as those of Office's fonts, and lines with them as high, where only a substitute is there (Noto Naskh is 14% wider than Arial); in Arabic also pairs of letters that Office's fonts move together
- [x] What a document says about its fonts (`fontsFor(document, fonts)`): alternatives, and what stands in for those; PANOSE, family, pitch, characters. From docx, doc, rtf, odt, ods, odp, pptx, ppt, xlsx, xlsb, xls and SpreadsheetML
- [x] A missing font for Chinese, Japanese or Korean becomes what Windows takes for its characters (SimSun, MS Mincho…), also for Latin letters. LibreOffice takes a Latin font for those
- [x] A missing font in a document of Word becomes what Word 2021 takes for it (asked with 118 names, in .docx and .rtf): first another font that the file names and Office has, then by its name (Helvetica Neue is Arial, Lucida Grande Segoe UI, Futura Century Gothic), else Cambria if the file says it is roman or does not list it, and Calibri for all others, whatever their pitch. Fonts that we have something alike for keep that (Gill Sans, Optima, Menlo), and documents from OpenDocument have what Writer would take
- [x] Where a document says nothing of the characters, by the name of the font: 华文宋体, STHeiti, Hiragino, Kozuka, 나눔고딕, 方正小标宋… lead to a font of that language, with serifs or without
- [-] The same for fonts of the Near East and South Asia (B Nazanin, Khmer OS): tried, and lines were further from LibreOffice's in all four documents with such fonts. The letters come from a font for the script, the heights from the one for Latin text
- [x] Fonts that come with a document, from docx, odt, ods, odp, rtf, pptx and ppt: used where the font is missing, read when they are needed. Those that may only be looked at do not go into a PDF
- [x] Written again: to docx, ODF, ppt and pptx (there as Embedded OpenType, which PowerPoint wants). [-] Those that PowerPoint packed do not go into ODF
- [x] The look of a font in DrawingML (`panose`, `pitchFamily`, `charset`) stays with the place that said it, in its own numbers; where nothing was said, nothing is written
- [x] Heights of lines of 91 fonts of Office, and widths of those that nothing replaces exactly (since Word takes them for others, also of Bell MT, Perpetua, Lucida Sans and seven more), so that pages end where they do in Word
- [x] Pairs of letters that stand closer (To, AV), for fonts of Office that something else stands in for: 28 fonts, 1.5 KB on a page for Aptos, Calibri, Arial and Times New Roman, 6 more when another is asked for. They are written as exactly as text needs them (`tools/fonts/letter-pairs.ts`), off by about 0.02% of its width. Word kerns every document made with its template of 2023, and text is 0.2 to 1.2% shorter by it. The free fonts with the same widths have the same pairs, but for Selawik, which has none
- [x] What stands in for Aptos, Aptos Narrow, Corbel, Constantia, Franklin Gothic Book and Trebuchet was chosen by how near it comes to Word's own letters in its PDFs, among families that have a bold and an italic (`tools/fonts/stand-ins.ts`: share of the ink that is the same, in the regular style; bold only for Aptos, Aptos Narrow and Trebuchet, italic for none). Source Sans 3 for Aptos has 0.60, Open Sans had 0.47; Selawik, without an italic, 0.61. For Gill Sans it was chosen by its measures only
- [ ] Not looked at for want of a PDF by Word with their letters: Tw Cen MT (its x is 403 thousandths high, that of URW Gothic, which stands in, 547), Bell MT and Californian FB (Linux Libertine is nearer by its measures), Lucida Bright (Noto Serif), Arial Black (Open Sans Extrabold), Franklin Gothic Medium and Demi (Source Sans 3, as for Book)
- [ ] A stand-in drawn a little smaller would come nearer still: Aptos 0.70 with Roboto at 0.86 of the size, Corbel 0.69 with Source Sans 3 at 0.95, Calibri Light 0.65 for 0.57 (`stand-ins.ts --sizes 0.86,0.9,0.95,1`). `Fonts` would have to tell painters and the PDF the size. That a twin (Gelasio for Georgia) fits best at 1 has not been checked
- [ ] The score against Word's PDFs (`tools/compare/run.ts --word`) and against PowerPoint's thumbnails (`tools/drawing/differences.ts`) has not been measured since the pairs of letters and the new stand-ins came
- [x] Which fonts a document uses, how much of it is in each, and what stands in for those that are not there (`fontsUsed`), so that a person can be told. A font that came with the document goes before any that stands in
- [x] PowerPoint rounds each measured letter to an eighth of a point. [Measured widths](../../tools/office/advances.ts) of Latin in MingLiU, PMingLiU, Yu Mincho, Batang, Gulim and Meiryo, and of Latin, kana and punctuation in MS PMincho. Bold letters in the same face can be wider or narrower
- [x] After the shape’s insets, PowerPoint fits text within whole eighths of a point and rounds the start and end indents separately to twips. Checked with 9,528 first lines around width, margin and indent boundaries
- [x] PowerPoint takes pair spacing from the Windows `kern` table, even when the newer GPOS table says otherwise, and rounds each adjustment to 1/200 pt. Measured with all four styles of Aptos, Aptos Display, Aptos Narrow, Arial, Calibri, Calibri Light, Cambria, Segoe UI, Tahoma, Times New Roman, Trebuchet MS and Verdana. The web font loader fetches [the adjustments](../../src/core/fonts/slide-kerning-data.ts) on demand
- [x] PowerPoint distinguishes letters that share a glyph for pair spacing, including the Unicode hyphen and the Greek question mark. The right character varies by face
- [~] Fonts still missing measures (SimHei, KaiTi, FangSong…) are taken to be on the same square as SimSun. Some heights, including those for Batang and Gulim, are still borrowed
- [x] Characters a font lacks come from one for their script, as the fonts beside it have serifs or not; those for private use, which mean something in their own font only, are not looked for in others
- [x] Symbol, Wingdings 1 to 3, Webdings, Marlett: private codes to Unicode when the font is missing

## Fonts for the web

An application puts a directory on its server that `tools/fonts/pack.ts` makes of the open fonts of the lab, and gets its `Fonts` from `webFonts('/fonts/')` (`core/fonts/web`). Whatever fonts somebody has, a document looks the same and its lines end at the same places.

- [x] Each font in pieces by script; Chinese, Japanese and Korean in some 330 each, by how often characters occur. 170 families are 137 MB in 8,378 files, the index with all of them is 18 KB compressed
- [x] Besides the lab's fonts 75 that people choose for their look, from Google Fonts, each with a regular and a bold (`POPULAR` in `pack.ts`). `--usual` leaves out the rare characters of some, which halves them
- [x] A menu of fonts shows each name in its own font without loading any: `WebFonts.names` has them drawn (`tools/fonts/names.ts`), 144 names in 86 KB compressed
- [x] Only the pieces with characters that occur are loaded: 25 KB for a letter in Calibri, 51 with bold; 43 for a slide with bullets in Arial and Wingdings; 250 to 370 for 400 letters of Japanese, 375 to 530 for 1,000; 257 for a formula
- [x] For layout, painting in a window and in a worker (`FontFace`) and PDF: the same bytes for all. Of 552 words in 12 fonts and 9 scripts as wide as measured are 552 in Chromium, 544 in Firefox, 543 in WebKit (Playwright's, on Linux; no Mac or phone has been tried)
- [~] Of the rest, bold that is made up is 2% wider in Firefox (signs), and WebKit is 0.4 to 4% off at "ffi" in fonts that have ligatures and no U+200C (Open Sans, Noto CJK): painting stretches these words to what was measured, so lines and the words beside them stay in place
- [x] Ligatures that Office does not show are off in WebKit too, which does not turn them off for letter spacing (`Fonts.written`)
- [x] WOFF, not WOFF2, which is a fifth to a quarter smaller (26 KB for 33 of Carlito, whole features) but needs a decoder for PDF; leaving out hinting saves more (52 to 33 KB) and nobody's screen needs it
- [x] Layout before the fonts are there, with the measures in the index: widths of the letters for those that replace Office's most used ones, an average for others. It costs 2.4 KB of the index. In 28 documents of the corpus the lines of the first page kept their text when the fonts came, but for 4% of them in ODT; in 42 of 57 nothing moved at all, and in the others text that is centered or in charts moved by a few points
- [x] Over a line of 4 Mbit/s with 50 ms each way (`test/slow-line.browser.ts`) a letter in Calibri can be read after 1.7 s, in a font of the browser, and is in Carlito after 2.0 s, without a line that moves: the pairs of letters of Calibri, Arial, Times New Roman and Aptos are known from the start. Loaded are 280 KB of scripts, 18 of the list of fonts and 52 of Carlito, regular and bold. Before the scripts are there nothing can be read
- [x] 57 documents of the corpus look as with the whole fonts, and load 25 KB in the middle (ODT 16, PPT 90; the most was 205)
- [x] Licenses: each font says its own (OFL, Apache, Bitstream Vera, GUST), with their texts in `LICENSES.txt`. Left out is what is under GPL, LGPL or IPA's (URW's, Culmus's, IPA's, Liberation Sans Narrow, OpenSymbol); other fonts take their place, TeX Gyre for URW's. A font whose name is reserved has another one inside
- [-] Forms of letters that Office does not offer (`aalt`, `dnom`, `case`…), and emoji, which are the system's: a font of them is 10 MB
- [x] What a font turns out not to have, since the index says only roughly what each has, comes from the next one in another round

## Unicode

- [x] Bidirectional text (UAX #9): all of BidiTest and BidiCharacterTest
- [x] Line breaks (UAX #14): all of LineBreakTest. Office departs from it on purpose, see `layout/breaks.ts`
- [x] Breaks as in Word: hyphens and dashes only in Latin text, a line may end after any space; kinsoku by the language of the text; Korean at spaces; `wordWrap` off; Thai, Lao, Khmer and Burmese by the browser's dictionary; Tibetan, Balinese, Javanese and Cham after syllables
- [x] Breaks as in LibreOffice for ODF: at a slash only if there is no other place in the line; "11-19" but not "COVID-19"
- [x] A document's own lists of characters that may not start or end a line (`noLineBreaksBefore/After`), for text in its East Asian language; small kana that may not start one (`strictFirstAndLastChars`)
- [ ] "xx /usr/bin": Unicode forbids a break before the slash, and so does Word's mode here. What Word does is not known
- [x] Letters as a reader counts them; words for moving and for a double click
- [x] Which of a style's fonts sets a character, with `hint`, right to left and complex runs
- [x] In documents of LibreOffice spaces, signs and numbers take the font of the letters before them, complex or East Asian, as they do there
- [x] Hyphenation by Liang's method, with TeX's and LibreOffice's files. The pack for the web has TeX's, unchanged, for 56 languages in 48 files; one comes when a word of its language does (German 122 KB compressed, English 18, French 7)
- [-] Czech, Armenian, Indonesian, Latvian, Macedonian and Romanian: their patterns are under GPL or LGPL, or say nothing. An application may bring them
- [x] Word's `autoHyphenation`: how many lines in a row, capitals, `suppressAutoHyphens`, text without proofing (`noProof`) whole; the zone, but not from Word 2013's mode on, which has none; the same from ODT and to it
- [~] Words are divided where Word divides them, but for a few that its dictionary knows better than TeX's patterns ("simulta-neously", "admin-istration", "unbelieva-bly" in Word's own PDFs). Only 15 .docx of the corpus have hyphens and marks of pages; where a word is divided at such a mark, the patterns allow it there too. Of 419 paragraphs in .doc files that want hyphens 408 have as many lines as Word says
- [~] In Word 2003's mode 16 of the 25 divided words at the ends of pages of one Russian document are divided at the same place, and 21 if a line had 2 points more. Why is not known, and there is no second document to tell
- [x] ODT: least letters before and after a hyphen, and of the word, as the document says. 19 documents were compared with LibreOffice; in a German report 160 of 167 divided words end the same lines. The last word of a paragraph stays whole where `no-last-word` says so
- [-] PowerPoint has no automatic hyphenation
- [x] Impress has (`fo:hyphenate`), read, laid out as there and written: in 14 templates in 7 languages the lines are the same as in LibreOffice

## Lines

- [x] Words, spaces that hang, words that are too long, no-break space and hyphen, optional hyphens, zero-width space
- [x] Tab stops: start, center, end, decimal (by language), bar; leaders; regular ones; the hanging indent as a stop; beyond the margin, in Word and in LibreOffice each in its own way; absolute tabs (`w:ptab`)
- [x] Indents, first line, hanging, negative; labels of lists with tab, space or nothing after them, aligned about their place, in the direction of the paragraph and in the font of their letters
- [x] Line heights: single, multiple, at least, exactly; as in Word, PowerPoint (1.2 times the size, whatever the font) and Excel; more room in fonts of East Asia. Letters that a font lacks do not make a line higher in LibreOffice; in Word they take the room of MS Mincho or Tahoma
- [x] The document grid: lines, and characters (`linesAndChars`, `snapToChars`)
- [x] A grid in OpenDocument, as measured in LibreOffice with 18 trials: a page has at most as many lines as it says, in the middle of its height, or at the top if there are footnotes; with `MsWordCompGridMetrics` as many as fit. Height for ruby lowers the text by half of it. [ ] Rows of tables that snap to the grid, and letters in squares (`base-width` with mode `both`)
- [x] Alignment: start, end, center, justified, distributed, Thai; lines that end in a break. In distributed Japanese text a full stop or closing bracket can stand half in the margin (`word-stops-compress2.docx` EA6b).
- [x] Justified lines that squeeze their spaces for one more word, or more of a divided one (Word 2013), by the measure of Word's own PDFs
- [x] Kashida in justified Arabic (`lowKashida`…): the spaces are stretched, more of them from medium on, as in Word's PDFs. [-] The strokes themselves, which LibreOffice makes longer
- [x] Room between East Asian and Latin letters or digits: in Word a quarter of the size, and only in documents with `useFELayout`, which ours have; none in PowerPoint, though LibreOffice adds it
- [x] Spaces as wide as half a letter of East Asia, or as the letters of their font on average (`balanceSpaces`): which of them, and in which documents, is in word-layout.md. `useFELayout` and the mode do not matter for it (asked of Word 2021)
- [x] Punctuation of East Asia that gives up its empty half beside other punctuation and for one more letter in the line (`compressPunctuation`), and that hangs in the margin. Word uses these rules with `useFELayout` and allows compression in distributed lines without it.
- [-] Kana that move closer together (`compressPunctuationAndJapaneseKana`): the punctuation gives way, the kana do not. No document of the corpus asks for it but three of docx-js's own trials, in which Word moves nothing, for they are without `useFELayout`
- [x] Letters moved together by more than they are wide lie on one another, as in PowerPoint
- [x] Superscript and subscript, raised text, letter spacing, scaled letters, small and all capitals by language; in Word small letters are of whole half points. [ ] How far Word raises them by the font's own numbers
- [x] Objects in the line; letters of several sizes aligned at the top, middle, baseline or bottom
- [x] Breaks of line, page and column; laying out only the rest of a paragraph
- [x] Lines around what floats: several stretches on a line, moving down where nothing fits; a tab to a stop beyond it goes on behind it
- [x] Lines with text of both directions; paragraphs from right to left; signs and spaces go the way that `w:rtl` says; letters of one word join though it is in several runs
- [~] The result of a field that stands for one character (`shows`) is not broken across lines
- [x] Text that runs down, with letters of East Asia or all upright, and signs in the forms or places they have there
- [x] Pictures in such text stay upright, in the line and floating, placed on the page as it is seen (VD1c, VD1d in Word's PDF of `word-stops-east-asian.docx`)
- [x] A frame whose text runs down or up (`w:textDirection` of its paragraphs, `writing-mode` of a text box in ODT): its height is the length of the lines. From and to docx, doc, rtf and odt
- [x] Ruby above its word, below or beside it (OpenDocument), as wide as Word makes it; one longer than a line goes on in the next, as in LibreOffice
- [x] Two lines in one, with brackets, and horizontal text within vertical (`w:eastAsianLayout`). That the letters of the two lines are half as large is assumed, not measured
- [x] Fitting text to a width (`w:fitText`), also over several runs

## From lines to scenes and back

- [x] Underlines, all of Word's 18 styles, in one height through runs of other sizes, but not under the spaces that hang at the end of a line; words only; strikes; highlights; borders; emphasis marks; leaders; effects; links
- [x] Caret, offset at a place, selection, moving by letter, word and as seen; in text of both directions
- [x] Text in a box: vertical alignment, columns, spaces, text that runs down or up, stacked, lines from left to right (Mongolian)

## On purpose not as in LibreOffice

- A tab before a word that does not fit stays in its line, as in Word
- Text about a centered tab moves back from the margin, as in Word
- `distribute` spreads letters too, as in Word
- Addresses are not broken after `/` and `?` in documents of Office; in ODF after `/`, if they do not fit into a line

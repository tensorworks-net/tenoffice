# The binary PowerPoint format (`src/slides/ppt/`)

`.ppt`, `.pps` and `.pot`, which are the same format. [MS-PPT] is the specification for PowerPoint 97 to 2003 and what later versions write for them; its chapters are
named below. PowerPoint 95 has no public one: its records were worked out from files. Shapes are `docs/checklist/office-art.md`'s. `[r]`: only read, `[w]`: only written.

How it was checked: `test/ppt.corpus.ts` reads every file of the corpus; `test/ppt-against-pptx.corpus.ts` compares what we read with our reading of the .pptx that
LibreOffice makes of the same file; `test/ppt-write.corpus.ts` writes .ppt and .pptx files as .ppt and reads them again; `test/ppt.fuzz.ts` damages real ones.
`test/ppt-libreoffice.corpus.ts` saves presentations (.ppt, .pptx, .odp) as .ppt and compares what LibreOffice shows of both: its last run is at the end of this page.
PowerPoint 2021 opened the examples and twelve real files that we had written (`test/office.test.ts`). Beside that stand a small picture that it
made of the first slide in most of its files (`tools/drawing/thumbnails.ts --app ppt` puts ours beside these), rules from the specification that share no code with our
reader (`test/strict/ppt.ts`; `test/ppt-strict.corpus.ts` holds PowerPoint's own files and ours against them), and what is in each of 661 files that it wrote itself:
which records in which order, of what size and with what marks (`src/slides/ppt/like-powerpoint.test.ts`).
The strict checks passed on all 448 readable Impress and PowerPoint files in the Apache OpenOffice archive after conversion to PPT. One damaged ODP was refused.
With `--ours`, the same checks include all 64 cases from the damage and fuzzing suites. The writer produced 54 valid files and the reader refused the other ten.

## The file (2.1–2.3)

- [x] Persist directory, with files that were saved incrementally many times; the newest version of each part counts `[r]`. Written whole
- [x] Documents without their list of parts, or with a damaged one: parts are looked for one after another, with a warning
- [x] A damaged slide costs that slide; damaged pictures, charts, objects and macros cost themselves. All with a warning
- [x] Formatting whose runs do not add up to the length of their text is damaged: what comes before that stays, with a warning (all others of 63,000 texts add up)
- [x] What PowerPoint always writes, we write: one level for titles and five for other text on masters, kinds of text that say nothing of their own, how far away slides
  are seen, how large placeholders of masters are `[w]`
- [x] Files with a password: RC4 with CryptoAPI, its pictures and properties too `[r]`, 128 bits when written. LibreOffice opens no encrypted .ppt at all, not even
  PowerPoint's: `msoffcrypto-tool` was the judge of ours, and `test/ppt-write.corpus.ts` opens them again
- [x] Properties of the file, built-in and custom
- [x] Macros are kept, also from .ppt to .pptm and back: both have the same compound file. They are encrypted with the rest
- [x] Custom XML and its properties in `MsoDataStore` (2.1.8) travel between PPT and PPTX. A password on the
  binary file leaves this storage readable and the writer warns. A repeated opening tag in the schema list of
  `0086-ppt.ppt` is repaired. All four items retain their data and identifiers on both saves.
  PowerPoint 16.0.20326 recognized the three generated items in each format and kept them on conversion.
  Its own PPT-to-PPT save dropped the store both for a file it made and for one TenOffice made.
- [~] PowerPoint 95: text with its formatting, masters, schemes, notes, footers, shapes, pictures, tables as shapes `[r]`. What the records of a look mean (patterns,
  shades, shadows, arrowheads) was found from PowerPoint's own pictures, from files that hold both versions and from LibreOffice. Not known: the preset shades other than
  Mahogany, drawn with their two colors, and the steps between of shades with one color. Seven files there are; four of them hold a version for PowerPoint 97 too, which
  is read instead, and from which the numbers of the next line are known
- [x] PowerPoint 95: transitions, how shapes and paragraphs come in, embedded documents `[r]`. No file has a sound or a slide that goes on by itself, so how these are said is
  not known. Where LibreOffice draws these files otherwise (no bullets, titles at the top of their box), PowerPoint's own thumbnails are as ours
- [x] An embedded object is written as it was packed only if its checksum is right, else packed anew: PowerPoint 2021 calls the whole file corrupted for a wrong one
  (2 of 500 in the corpus, both in a test file of Tika)
- [~] PowerPoint 4 and 3, another format altogether, worked out from the three files and the one that there are: slides, masters, notes, schemes, text with its
  formatting, bullets, shapes, patterns, shades, shadows, pictures, embedded documents `[r]`. They are taken for PowerPoint 95 from there on. Those of version 4 look
  like their own thumbnails; there is none for version 3. Not read: tabs, transitions, builds, outline and handout masters, lines with a pattern
- [-] PowerPoint 2 and older are refused by name: no file has turned up
- [-] The password that protects against changes, the state of toolbars, mail headers, settings of saving as a web page, broadcasts, lists for merging reviews,
  slide libraries, tags of add-ins (8 of 263 files): neither read nor kept

## The document (2.4)

- [x] Size of slides and notes, number of the first slide, right to left, titles without footers
- [x] The first number is limited to 0 through 9999. Wheel transitions can have 1, 2, 3, 4 or 8 spokes.
  PowerPoint 2021 refused files outside these ranges. The writer warns when it substitutes a value.
- [x] Slides, their order, hidden ones, names
- [x] Settings of the show, custom shows (2.6)
- [x] Show names, links and the selection agree when names repeat or the selected name exceeds its 31 UTF-16 units.
  PowerPoint 2021 accepted kiosk delays of zero and five minutes. It refused all twelve other times tried, including one
  millisecond to either side of five minutes. Other delays become five minutes. Ranges are limited to 1 through 32767.
  The writer warns of these changes.
- [x] Guides of slides and notes. In .pptx masters and layouts may have their own, which the writer leaves out with a warning
- [-] Grid, zoom and which view was open
- [x] Fonts with their character set, family and pitch, which go with each name in the text as a .pptx has them; the ten numbers of a font's look (panose) have no place in the format
- [x] Font files that are in the presentation; they are written packed as PowerPoint has them
- [-] Default ruler: it only differs from the default style of text beside it in 3 of 785 files, and none of them shows which of the two PowerPoint goes by. The style counts
- [x] Standard, strict and custom East Asian line break rules (Kinsoku) in the environment and PowerPoint 2000 tags.
  The Japanese lists go in the environment. The tags identify the language and carry Chinese or Korean lists.
- [-] Sections, comments' threads, the unused formatting of themes: in newer formats only. The writer says when it leaves something out

## Masters and layouts (2.5)

- [x] Slide masters and title masters; files with several. A title master becomes the layout of title slides
- [x] Layouts of PowerPoint 2007 and later, which are in the file as DrawingML; what else is on them is taken from the "composite" masters for older programs
- [x] The 14 fixed arrangements of placeholders of older files become a layout each, where slides use them
- [x] Composite masters with a theme, a color scheme or a background of their own: the layout has them, for its DrawingML says nothing of it
- [x] Slides that older versions changed name no layout: they get one of the master's with places for the same things, or one is made
- [x] Text says what differs from the old styles. Where the layout in DrawingML looks otherwise than these, the shape says the old style itself, as PowerPoint shows it
- [x] Written for both: masters and composite masters in the old records, layouts, themes, color maps and text styles beside them
- [-] The order of a layout's own shapes among its placeholders: they are kept in the composite master, as PowerPoint does it, so the placeholders come last. On slides it is not seen
- [x] Notes and handout masters
- [x] Backgrounds, and whether shapes and colors of the master are shown
- [x] PowerPoint 2021 shades a gradient exactly from the middle of the slide from the title instead. To keep a centered
  gradient centered we place its point one 16.16 unit to the left and keep the exact position in DrawingML.
- [x] Gradient backgrounds. LibreOffice shows none that goes around a point: for programs like it a plain one in the same direction is in the old records, and the real
  one in the DrawingML beside them `[w]`

## Colors and themes (2.4.17, 2.11)

- [x] Color schemes of eight colors become themes with the map of which color is which, for masters and for slides with their own
- [x] The theme in the file is preferred when it is there, with its fonts, effects and the overrides of slides
- [x] Pictures whose colors follow the scheme (2.7.9): the metafile is recolored when read `[r]`

## Text (2.9)

- [x] Characters of one and two bytes, line breaks, fields (slide number, date and time in 13 forms and in one's own, header, footer; whether a date is today's is said once for all slides or by the slide), special characters
- [x] All formatting of characters and paragraphs; only what differs from the master is written
- [x] Bold and italic are never written where the master says the same: PowerPoint 2021 takes them for the opposite of the master as soon as they are there, whatever
  their value. Underline, shadow and emboss go by their value (measured with each on and off, in titles, text on four levels and text boxes)
- [x] The styles of masters by kind of text and level, and the document's
- [x] Rulers: indents by level, tabs. They are the shape's: where paragraphs differ, older versions get the indents of most of them and the tabs that are used, and the
  DrawingML has them all `[w]`
- [x] A hanging indent may exceed the margin. PowerPoint 2021 kept a 42.5 pt hanging indent with both
  a zero margin and a 27 pt margin after opening, saving and reopening the generated PPT files.
- [x] Bullets: characters with font, size and color, each only where a flag says that the bullet does not go by the text; pictures, automatic numbers in 41 forms (2.9.69)
- [x] Shadows of text, in the colors that PowerPoint gives them when it makes a .pptx: by how light the background and the text are
- [x] Languages, with spelling and grammar marks left out
- [x] Text that is shrunk to fit: the sizes and line spacing that come of it are in the old records, as PowerPoint writes them, and what it was in the DrawingML `[w]`.
  LibreOffice may shrink the text of placeholders once more, also in PowerPoint's own files
- [x] Lines of OpenDocument, which are as high as the font and not 1.2 times its size: the difference becomes line spacing in whole percents (`src/slides/office-lines.ts`) `[w]`
- [x] Letters with a pattern or without a fill: older versions see the nearest color, newer ones all of it in the DrawingML `[w]`
- [x] When DrawingML with blotted-out text is beside a shape, its formatting is joined with the characters of the records, which may have been changed since
- [x] Vertical text boxes with rotated, Mongolian or stacked text have their editable DrawingML beside a metafile for older readers.
  PowerPoint 2021 retained all six vertical directions on opening and saving as PPTX. Checked the picture in LibreOffice as well.
- [~] Fonts for complex scripts and further East Asian ones (extension 10) `[r]`; when written they are in the DrawingML beside the text
- [-] The font for ANSI characters where it is another than the text's: PowerPoint does not show it
- [~] Formulas: text in one line, as √(x+1), for older versions. PowerPoint 2010 and later find the formula in the DrawingML
- [-] Bookmarks in text, smart tags

## Shapes (2.7)

- [x] Placeholders of all kinds, with what they take from layout and master, also on notes and handouts
- [x] The DrawingML of PowerPoint calls some of them placeholders without a place on the layout, for it has to be understood without one: a title is the layout's all the
  same (30 in 125 files), others stand where their anchor says `[r]`
- [x] Headers and footers: of the document, of notes, of single slides, with what the master's own text says around the marks; the footer of the master where no one says what is shown
- [x] Tables: groups of rectangles and lines become tables with merged cells, borders, fills, and are written as both. Table styles beside them
- [x] Tables from right to left: their first column is the rectangles on the right. Only one file of the corpus has such a table (`complex_100p.ppt`), and its cells are empty
- [x] Edges inside of merged cells that no other cell begins at: older versions have no such row or column, the DrawingML beside them does, and is believed `[r]`
- [~] Rows of tables are written as high as the text needs, if that is surely more than the file says. 6 of 295 tables of old files have another height when they are
  saved and read again: two whose text never had room in their rows (scaled as a whole), one without its font, three with large empty cells `[w]`
- [x] Diagrams (SmartArt): kept from .pptx, with the shapes for older programs, also after their text was edited in these shapes
- [x] Links on shapes and text: to addresses, files, slides, shows, the next and the last one, programs, macros; when clicked or, for shapes, pointed at; tips
- [x] Links that do nothing (230 on text) look like ordinary text, as in PowerPoint's thumbnails; links in the color of their text keep it `[w]`
- [x] Paths of files: plain in this format, addresses (`file:///C:\My%20files\x.avi`) in the model and in packages, where Office takes a raw space for damage `[r]` `[w]`
- [-] Links on text when pointed at, sounds of actions: no .ppt of 451 has either. The model has no place for them, and .pptx loses them too
- [x] Embedded documents with their picture, data, program and what that calls them; linked ones by their picture `[r]`. One that nobody changed is written as it was, packed.
  The picture names its document, or LibreOffice sees nothing but a picture (`pictureId`, in 2554 of 2577 of PowerPoint's own) `[w]`
- [x] Pictures that one can see through: older versions have no such thing and see a shape filled with the picture; a small crop is lost to them `[w]`
- [x] Boxes that are to fit their text and are far larger, as other programs write them: only the DrawingML says that they are to fit, or LibreOffice shrinks them `[w]`
- [x] Charts: those of Microsoft Graph and Excel are read into our chart model from the data in the object, and drawn from the picture in the file
- [x] Such a chart once it was edited: the object is given up, with a warning, and it is written like a chart of a .pptx, with a workbook of its own. Untouched ones keep every byte
- [~] Charts of a .pptx are written as shapes with their DrawingML beside them. PowerPoint 2007 and later see a chart, older versions and LibreOffice the shapes
- [~] Controls (ActiveX): their picture, without the line that some say they have and that PowerPoint does not draw `[r]`
- [-] Titles of groups and embedded objects, that these are only decoration, and some of their locks: no place for it, with a warning. Pictures and shapes have it in their DrawingML
- [-] Ink becomes a picture

## Sound, video, animation (2.4.16, 2.8, 2.10)

- [x] Transitions of the format with direction, speed, sound and time
  PowerPoint 2021 distinguishes directions 0, 1 and 2 of effect 0 as cut, cut through black and no transition.
  It reports 0.5, 0.75 and 1 second for fast, medium and slow on both PPT and PPTX.
- [-] Transitions of newer versions become a fade, with a warning; exact durations are left out
- [x] Animations since PowerPoint 2002: the whole tree of times, conditions, effects, targets and builds; the newest version of it when written by 2007 and later
- [x] Animations of PowerPoint 97 and 2000: effect, order, times and text by paragraph become what newer versions make of them: the same as LibreOffice's on 831 of 900
  slides of 38 files, and by the specification on the rest. Written beside the tree as PowerPoint does it (159 of 161 records of three samples say the same as its own), with
  the number (HashCode10Atom) by which it sees that they belong together: ours is what PowerPoint wrote on 866 of 889 slides, and on the other 23 an older program had
  changed the animation since. Such a tree is not read, but the old records, as PowerPoint does it
- [x] Parts of charts by series and category, of SmartArt and of WordArt, for which the tree has no numbers: the whole tree is beside it as DrawingML
- [-] That a slide does not show the animations of its master: no place for it. The writer says so if the master has some
- [x] Sounds in the file (WAV, AIFF), videos and sounds outside of it
- [~] Videos in a .pptx: PowerPoint 2010 and later find them in the DrawingML; older versions see their picture
- [-] MP3 and other kinds of sound are left out with a warning: there is no place for them. Tracks of a CD are read as their picture

## Comments (2.5.18)

- [x] Author, initials, date, place and text
- [~] Answers become comments of their own when written; which shape a comment is about and that it is resolved is left out. With a warning

## Results (2026-12-26)

- 200 presentations saved as .ppt and opened by LibreOffice (80 .pptx, 63 .ppt, 57 .odp): all with the same number of slides, 178 with exactly the same words, 94.5 % of the
  words in the same line. Its picture of the file before and after saving is as close to ours: 77.9 before, 79.2 after (.pptx 70.6 and 75.2, .ppt 76.9 and 77.6, .odp 87.7 and
  86.1). Of 418 slides 309 look the same to it and 35 clearly do not: mostly what it has no way to show in this format (fades with many colors, dashes, soft shadows)
- Drawing 200 .ppt next to LibreOffice: the same number of pages in all, 95 % of the words on the right page and 89 % in the right line, 80.8 of 100 by the picture. The worst
  by cause: LibreOffice shrinks text a second time, the records say what we show, or the file is damaged. Where PowerPoint left a thumbnail, it is as ours
- PowerPoint's own small pictures of 274 unchanged first slides: 0.832 on average, 180 above 0.8, 19 under 0.6. Of 500 lines of text in 357 files, half are not higher or lower than
  its own by any amount to speak of (median 0.00 points, eight of ten between -1.0 and +0.7)
- Written as .ppt and read again: 744 of 918 files are exactly the same. This was before the pictures' second copies were left out; since then only a sample was
  repeated (61 of 70). The others differ in defaults that are now said, languages and the looks of fonts
- Rules of the specification: what we write from 51 .ppt, 142 .pptx and 81 .odp breaks none. 144 damaged files: none hangs or fails
- Size: of the 125 largest files none becomes more than a third larger when saved. Of 60 that once grew by more than half, ten small ones with many slides still do, up to 2.9
  times: DrawingML beside each placeholder, about 1.4 KB each
- Speed, on a busy server: the slowest to open takes 1.5 s (`0014-ppt.ppt`, 3.3 MB), the slowest to save 2.9 s (`0086-ppt.ppt`, 84 slides)

## Open

- Nothing written here has been opened in PowerPoint
- `test/ppt-write.corpus.ts --from ppt` over all files, and `test/slides-kept.corpus.ts --own --as ppt --seed 7`, have not been run since the last changes (second copies of pictures,
  titles without a place on the layout, pictures that the DrawingML leaves out)
- The posters `005486.ppt` and `005493.ppt` take LibreOffice's comparison more than its 30 s; with more time they score 91.4 and 86.6
- What is marked `[~]` above; the largest: rows of tables whose text never had room, charts of a .pptx as shapes for older versions, the preset shades of PowerPoint 95

# OpenDocument (`core/odf`, `word/odt`, `sheets/ods`, `slides/odp`)

OpenDocument 1.4 (OASIS), parts 2 (packages), 3 (schema) and 4 (formulas), with the extensions that LibreOffice writes (`loext`, `calcext`, `officeooo`,
`drawooo`, `field`), as LibreOffice 26.8 does it. Read, written and read again by `test/odf.corpus.ts`; what is written is checked against the schema by
`test/odf.validate.py`; it is looked at beside LibreOffice by `tools/compare`; and documents of Microsoft's formats are written as OpenDocument, opened in LibreOffice
and compared with what that makes of the originals (`test/odt.pairs.ts`, `test/ods.pairs.ts`, `test/odf.write.ts`).

Written is ODF 1.3 with LibreOffice's extensions in their own namespaces, for that is what most programs read.

## Packages (part 2) and the document as a whole (part 3 §3)

- [x] odt, ott, odm, fodt; ods, ots, fods; odp, otp, fodp: read and written. `mimetype` is first in the zip and not compressed; `META-INF/manifest.xml` names every part
- [x] Flat files (one XML file) with pictures and other documents inside as base64
- [x] Files of OpenOffice.org 1 to 4, StarOffice, KOffice, Calligra, AbiWord, Gnumeric, Google and Microsoft Office are read, with what each of them does differently
  where that is known: values of old kinds (`fo_:` names, inches without units, `style:enable-numbering`), defaults that depend on the program
- [x] Files with a password: AES-256 with Argon2id or PBKDF2, the older AES and Blowfish kinds, and LibreOffice's encrypted package in a package. Saved with one as well
- [-] Flat files have no passwords, by the standard
- [-] Digital signatures: any change breaks them, so they are left out, and that is said when it is saved
- [x] Properties: title, subject, keywords, description, people, dates, statistics, template, custom ones of every kind (`core/document/odf-properties.ts`)
- [x] Settings of the application are kept; those that change the layout are known and count (see below). The state of the window and of the printer goes
- [x] Form controls (`office:forms`, §13) are shown as what they look like (`core/odf/controls.ts`): fields with what is in them, lists, buttons, check boxes, options, labels. Formats that do
  not know them get that shape
- [~] They cannot be filled in here; a list shows what is chosen, a grid its box
- [x] Macros, dialogs, forms, toolbars, event listeners of the document and of shapes, and documents in documents (also those in them) are kept as they are
- [x] What a package loses when it is saved, looked at in files of all three kinds with `test/losses.corpus.ts`: thumbnails, previews of tables, the layout cache and LibreOffice's pictures of charts
  and formulas, which would be out of date; empty entries of `Configurations2`; `manifest.rdf` where it only names the parts; pictures that nothing names or only a fill that nothing has
- [~] RDF metadata files are kept. In Writer the prefix and suffix of `text:meta-field` become ordinary text,
  including nested fields and a suffix under ruby. The reader warns that the metadata marks themselves are lost.
- [x] Fonts: `office:font-face-decls` with generic families and pitches; fonts in the file are read and written
- [x] Damaged files: what can be read is, with a warning. Endless repeats, groups in groups and styles based on each other have limits

## Styles (§16) and formatting (§17, §20)

- [x] Common, default and automatic styles, based on each other; names with characters that XML does not allow; `loext:theme` and colors that go by it
- [x] `style:text-properties`: fonts (Western, East Asian and complex ones), size, weight, slant, colors, underline, overline and strikethrough with their kinds and
  colors, capitals, position, spacing, kerning, scale, rotation, relief, outline, shadow, background, borders, languages, hidden text, hyphenation
- [~] Text that has a look of its own for East Asian script is split by script, for a run has one size and weight here
- [x] `style:paragraph-properties`: margins, indents, alignment, line height and its kinds, space above and below, tab stops with leaders, borders and the room inside them,
  background, breaks, keeping together, widows, drop caps, hyphenation, writing direction, grid
- [~] `style:line-spacing` (0.1 % of the files) and `style:register-true` (lines at the same height on both sides of a sheet, 0.3 %) are kept, and not laid out
- [~] A text that lines are drawn through with (`style:text-line-through-text`, one file of 1,490) gets an ordinary line
- [x] Shadows of paragraphs (`style:shadow`), with the room that they take at their side
- [x] Borders: single, double, dotted, dashed, dash-dot, thick-thin in all of Word's widths, 3-D ones. `[~]` Those of three lines are written as two
- [x] Borders of paragraphs are within the margins, as the standard has it, and beyond them in Word: indents are changed on the way in and out. Room inside counts at
  sides without a line, too
- [x] Data styles (§16.29) ↔ number format codes: numbers, scientific, fractions, percentages, currencies, dates, times, durations, booleans, text, conditions by `style:map`,
  colors, literal text in the middle of digits, other calendars and digits
- [x] Fill: solid, gradients of all kinds with several colors and transparency (`draw:gradient`, `draw:opacity`, `loext:gradient-stop`), hatches, pictures (stretched, tiled, placed),
  patterns
- [x] A pair of `loext:opacity-stop` entries at one offset keeps a sharp edge, including where the color also changes.
  Impress showed the same 30 sampled colors before and after TenOffice resaved six gradients in ODP.
  PowerPoint 2021 matched all 30 samples in the corresponding PPTX files with and without the ODP round trip.
- [~] Patterns of DrawingML that are not lines become pictures of 8 × 8 pixels. Reading them again gives a picture
- [x] Lines: width, dashes, arrowheads, ends and joints, transparency; shadows, glow, soft edges
- [x] Bullets and numbers (§16.30): both ways of placing them (`label-width-and-position`, `label-alignment`), characters, pictures, numbers with levels

## Text documents (`word/odt`): text (§5, §6)

- [x] Paragraphs, headings with outline levels, spans, links, line breaks, tabs, repeated spaces, soft hyphens and hyphens that do not break
- [x] Lists without a style, or with one that is missing, have the bullets of LibreOffice
- [x] Lists: nested, continued (`text:continue-list`, `continue-numbering`), restarted, overridden at an item, headers without a number, `text:numbered-paragraph`,
  the numbering of headings
- [~] Paragraphs in an item that have no number of their own stand below its text; that they belong to it is not known afterwards
- [x] Numbers of all the kinds that Word has, by its words for them (`1st, 2nd, 3rd, ...`) and LibreOffice's (`1st`). Where these differ one is written: ordinal numbers, numbers in
  words, footnote signs and Russian letters are LibreOffice's, which Word 2021 shows as plain numbers `[w]`
- [x] Lists that share a count, that begin at a level below, that start anew, or that a deleted paragraph is in: numbers that would come out differently are said (`text:start-value`,
  `text:continue-list`). In 68 documents of Word, written as odt and opened in LibreOffice, 1,743 of 1,749 paragraphs have the number that Word's file gives them
- [x] Levels whose numbers are all decimal (Word's "legal" ones, `loext:is-legal`)
- [~] That a level restarts after another than the one above it has no words here: the numbers are right until something is put in between
- [x] Tracked changes: insertions, deletions with the text back in its place, changes of formatting, by whom and when; documents that do not show them (`ShowRedlineChanges`) are laid out as if all were accepted
- [~] Changes of formatting do not say what it was before. Rows that were inserted or deleted as a whole are written without a mark
- [x] Footnotes and endnotes with their settings, comments with ranges, answers and "resolved", bookmarks, reference marks, ruby
- [x] Ruby alignment and spacing when either line is wider, checked against 20 Writer PDF examples.
  All 114 visible characters in OpenOffice's `TESTMETA.odt` were within 0.3 pt of LibreOffice 26.8.
- [x] Fields (§7): page, pages, dates and times with their formats, document properties, author and sender, chapters, file, template, statistics, variables, sequences, references to
  bookmarks, marks, notes and numbers, conditional and hidden text and paragraphs, databases, macros, scripts, placeholders. What Word has no field for keeps its element.
  Fields that the file leaves empty are filled from the document. Style references carry their style name and first/last
  and numbering flags between `text:style-ref`, `loext:style-ref` and STYLEREF. Plain chapter numbers use STYLEREF `\s`.
  A chapter number and name together use two STYLEREF fields inside QUOTE, checked in body text and headers with Word 2021.
- [~] Fields within the instruction of a field that OpenDocument does not know are written as text. Several looks within the result of one become one
- [x] Styles of Word's that have the name of one of LibreOffice's stay apart; letters that are raised by any share and of any size; tab stops counted from the indent (`TabsRelativeToIndent`); the gap after the number of a note
- [x] Links in Word's tables of contents are written without the look of links, as Word shows them
- [x] Indexes (§8): contents, illustrations, tables, objects, alphabetical, user-defined, bibliography, with their marks, sources and templates
- [x] Indexes with only a title keep the field and take no extra line. An explicit blank entry stays visible (`TESTXMLID.odt`).
- [~] `text:bibliography-configuration` is not read, only kept
- [x] Content controls, drop-down fields and the form fields of old Word files; formulas (MathML ↔ OMML) in the line and by themselves
- [x] Files that Word wrote: their default style is `Normal`, for they have no `Standard` `[w]`
- [x] Hebrew, Arabic, Thai and the like are marked `rtl` or `complex` when read, for Word knows by that alone which font, size and weight is theirs `[w]`; é, – and Greek letters
  have the font of Latin text there, which Word asks for apart `[w]`
- [x] Hidden sections (what is in them has no say in pages and columns), sections with columns, protection, links to other files; conditional paragraph styles
- [x] Sections and their conditions: hidden is one that says so, or whose condition says so and was true when it was saved
- [~] Sections with a background or indents: the background is kept, not painted. So are pictures behind paragraphs and cells (`style:background-image`)

## Text documents: pages (§16.5, §16.9)

- [x] Page styles as sections: size, margins, borders, background, columns with a line between them, gutter, numbering, footnote lines, grid, line numbers, right-to-left and vertical text
- [x] Headers and footers for all pages, left ones, first ones; a first page with a page style of its own, also with other margins; left and right pages by turns
- [~] When left and right page styles alternate, every page begins its own style. The active first-page
  and left-page variants survive saving as ODT and DOCX ([tdf#135216](https://bugs.documentfoundation.org/show_bug.cgi?id=135216)).
  Unused variants can be lost when combining the pair into one section.
- [x] Headers are as high as what is in them, at least as high as they say, with the gap to the text that they say; or of a fixed height (`svg:height`)
- [~] What does not fit in a header of a fixed height is not cut off
- [~] Whether the grid of a page is Word's or LibreOffice's own (`style:layout-grid-standard-mode`) is read and written; that lines of the latter begin at its lines is not laid out
- [~] A first page of another size, or with other columns, is a section of its own: text that runs on from it does not change to the second by itself
- [-] Page styles that no page uses are left out; which ones is said when the file is opened
- [x] Borders and colors of the areas of headers and footers, with the room inside them
- [x] Backgrounds of pages and of the areas of headers and footers: colors, gradients, hatches and pictures, tiled, stretched or in a corner, also as older files say it (`style:background-image`); each page style its own
- [~] In files of OpenOffice, and of LibreOffice before 6.3, they go to the margins only. They are shown so, but what is written goes to the edges of the paper, for the format has no word for it; that is said
- [~] What notes say when they go on on the next page (`text:note-continuation-notice-forward`), as plain text. What stands before the rest of one there (`…-backward`) is not read
- [x] Pages that are counted from any number, also from 0
- [x] What changes the layout in the settings counts: how spaces between paragraphs add up, space at the top of pages and in cells, tab stops, also beyond the margin, lines of older documents, the last paragraph of a cell when it is empty, room within borders,
  numbers that look like the end of their paragraph, what a multiple of the line height adds at borders and at the end of pages, where drawings are counted from, justified lines that may shrink
- [x] Lines are as high as LibreOffice makes them: fonts have the heights that they have on a printer of 600 dots per inch (`core/fonts/in-dots.ts`)

## Text documents: tables (§9) and drawings (§10)

- [x] Tables: widths fixed, relative or between the margins; space above and below; merged cells; cells that are divided (`table:is-sub-table`); tables in cells; repeated headings; rows that may not break; borders, backgrounds, padding,
  vertical alignment, direction; breaks before; `table:table-template` names kept
- [~] The looks that Word's table styles give are written to the cells, for text documents have no such styles that programs would read
- [~] `table:border-model="separating"` is kept; neighbors share their lines in the layout
- [ ] Text boxes of Word that stand in the line: LibreOffice puts their text at the start of the paragraph, away from the box. It does not with the box's parent style `Frame` left out, nor in a file of its own that has it, whose
  `Frame` says more than ours, which is empty: look there first (`aspose-words-net/…/Doc2Pdf/Template.doc` as odt, page 5, "Inline text box"; its page 4 is an empty page too many)
- [x] Pictures, text frames (also as wide as their text, `fo:min-width`), shapes, groups, connectors, charts, formulas, embedded objects; anchored to the page, a paragraph, a character or as one; all kinds of wrapping
- [x] Frames that hold one floating table are Word's floating tables, and the other way round, also over several pages
- [x] Drawings are placed by the paragraph's text or by the space above it, whichever the file says, also in the older way of counting; aligned with their margins, and with all of a paragraph's
  height; in the area of the text, of the header or of the footer if they are to stay with their text (`style:flow-with-text`)
- [x] Drawings that stand in the line go below the baseline as far as they say
- [x] A text box with a missing style uses Writer's built-in `Frame` margins, padding, outline and alignment. Automatic graphics without a parent keep their own positions.
- [x] What documents of Word have and OpenDocument has no words for is said when they are saved (`word/odt/losses.ts`)
- [x] Linked text frames (`draw:chain-next-name`) share their text in link order, including links across pages in OpenOffice's trifold brochure and within groups (`tdf73499`). A final frame with a minimum height can grow to fit the rest.
- [x] Writer inherits and applies `fo:widows` and `fo:orphans` separately at each break. The trifold brochure retains all 1,981 words when saved and reopened in LibreOffice.
- [x] Writer text frames fill their columns in order, grow past their minimum height and carry a section in columns across linked frames. Nested equal columns in `tdf156725` and the 49 numbered paragraphs of `linked_frames_section_bug.odt` match Writer.
- [x] A section covering a table cell balances text across columns as in `tdf118058`. Its columns split across pages and support caret movement, hit testing and selection.
- [~] Unequal columns of the frame itself use equal widths. Within a frame, only a section around the whole text is laid out in columns.
- [~] Whether a drawing is anchored to a paragraph or to a character in it is not known afterwards. Rotated and nonrectangular Word shapes keep their outlines instead of becoming linked frames.
- [~] Image maps are kept, but a click does not follow them. Contours (`draw:contour-polygon`, 3 files of 2,578) are kept: text goes around the outline of the shape itself, not around that of the file
- [x] Pictures in several forms (a PDF and a PNG of it): the first that can be drawn is shown, all are kept
- [x] Documents of just anchored drawings make the pages named by the anchors, including empty pages between them (`tdf161990`, `tdf135056` and OpenOffice's duplex sales contract).
- [~] Where body text can run over a page, frames anchored to a page are placed by the file's own breaks and the left or right master page.
- [-] Applets and frames with web pages: a box, with the element kept

## Spreadsheets (`sheets/ods`)

- [x] Values of all kinds, text with formatting in part of it, links, errors; repeated rows and cells without making cells of them (a million rows that are only formatted are one entry)
- [x] Write each formula cell separately, including typed errors. Calc drops formulas after the first repeated
  row and shifts cells left after a repeated formula column. Identical rows and columns of values still repeat.
- [x] Keep an uncached LET local name from opening as zero in Calc. Turn off implicit label lookup only
  when a local name needs it and formulas have no quoted labels. Preserve explicit workbook settings.
- [x] Formulas (part 4) through `sheets/formula/openformula.ts`: OpenFormula and the older `oooc:` ones; array formulas; other workbooks with what they last held
- [~] Formulas that spill are written as array formulas of the size they had
- [x] Rows and columns: sizes, hidden, filtered, grouped, breaks, default styles; rows without a height of their own are measured
- [x] Cell formats: fonts, fills, borders with diagonals, alignment, wrapping, shrinking, rotation, stacked text, protection, number formats
- [~] Indents are rounded to steps of the program they come from. The room inside a cell is one for all sides. Fills with a pattern or a gradient are one color
- [-] Capitals, relief, spacing and languages of the text of cells: the model of sheets has no place for them
- [x] Merged cells; named styles; conditional formats (`calcext`, and `style:map` in older files): comparisons, formulas, dates, texts, top and bottom, averages, duplicates, color scales, data bars, icons
- [x] Adjacent vertical merges retain separate anchors under ODF 1.3 §19.675. Both sheets of
  [tdf#134161](https://bugs.documentfoundation.org/show_bug.cgi?id=134161) keep all 26 ranges in ODS and XLSX.
- [~] Rules about averages with standard deviations, and icons in reverse order: written as the nearest that there is
- [x] Names (of the workbook and of sheets), print ranges, repeated rows and columns, database ranges with filters and sort order, tables, validations with messages, sparklines
- [x] Page styles with headers and footers, scaling, order, grid, centering; sheets with different ones
- [x] Comments with their place and the look of their text, drawings and charts on cells, sizes that go with the cells; views: frozen and split panes, zoom, grid, tabs with colors, hidden sheets
- [~] OpenDocument keeps the original DataPilot definition. Range-based tables with one row field, an optional column field, one measure and grand totals can also be saved as working XLSX pivots. Explicit item groups, the displayed sort order and a hidden blank item are supported. A generated grouped example opened and refreshed in Excel 2021.
- [~] For filtered sources, more complex layouts, unmatched labels or sources exceeding the repeated-cell budget, XLSX retains the displayed cells only. New XLSX pivots saved to ODS also keep their cells only. Editing the pivot definition does not regenerate DataPilot XML.
- [~] Protection of sheets: what is allowed is read and written; password hashes that only Excel knows are left out
- [-] Tracked changes, arrows of the detective, areas linked to other files, colors of the windows of comments: left out, and that is said when the file is opened. Scenarios and consolidation are kept where they are elements of the document
- [x] Answers to comments, who wrote them and whether they are resolved (`loext:threaded-comment`, `loext:persons`); other programs find them as text in the comment
- [x] What a workbook has and OpenDocument has no words for is said when it is saved (`sheets/ods/losses.ts`): table styles, formulas of table columns, filters by days or icons, slicers,
  passwords that only Excel knows, protected ranges, pictures behind sheets, macros of shapes, names that only Excel knows, errors that are not to be marked
- [~] Pictures that are the value of a cell are written over it, for no program finds them in it. A filter has buttons at all of its columns or at none
- [x] Links of cells with numbers, formulas or nothing in them (`style:hyperlink`, `loext:hyperlink` in the style of the cell, as LibreOffice writes them: it kept all five kinds that were tried). A link that very many cells have is left out in most of them, and that is said
- [x] Whether formulas are only computed when that is asked for (`AutoCalculate`); drawings that move with their cells, but keep their size, or do not move at all

## Presentations (`slides/odp`)

- [x] Slides, notes, masters and the arrangements of placeholders on them ↔ our masters and layouts; sizes, backgrounds, hidden slides, names
- [x] Impress numbered layouts use the type after `T`. A slide with a notes layout uses a blank PowerPoint layout.
- [~] The Impress view setting `AnchoredTextOverflowLegacy` survives editing and saving. With the setting absent, Impress
  uses the legacy behavior in an ODP package and the modern behavior in flat XML (tdf#99729). In legacy mode,
  overflowing horizontal text aligned left, right or center in a single column starts at the top. Checked with generated
  ODP and FODP in Impress and matching PPT and PPTX in PowerPoint 2021. The PowerPoint formats use a top anchor when
  the measured text overflows on export. A font substitution near the fit threshold can affect that choice, and enlarging
  a converted box in PowerPoint retains the top anchor.
- [x] Placeholders take their text's look from the master's styles, level by level; what a placeholder says itself is only what differs
- [x] A picture placeholder can carry an editable caption inside `draw:image`. Its picture stays on the slide when the caption is cleared.
- [~] Picture placeholders retain the clip outline (`loext:graphic-clip-poly`) even before a picture is inserted. One custom path can hold several contours.
  Multiple independent DrawingML paths still use the general shape fallback on export to OpenDocument.
- [x] Headers, footers, dates and numbers, on the master and by slide; those with a look or a place of their own on a slide keep both
- [~] Dates have the formats that LibreOffice knows for them, in the language of their text
- [x] Transitions, with those of PowerPoint that LibreOffice has names for, and times: where a page only says fast or slow, or nothing, as many seconds as LibreOffice takes for that
- [x] Embedded sounds of transitions, once, on and on, and the end of those that play (`anim:audio`, `stop-audio`). `[~]` They are left out of flat files.
  Opening a slide with a transition sound outside the file gives a warning and leaves the sound out.
- [x] Animations: entrances, exits, emphasis, motion paths, text by paragraph, word or letter, triggers, repeats, sounds, media; presets keep their names; what becomes of a
  shape after its effect (hidden, or in another color)
  PowerPoint click groups keep their start types separately from their effects. Effects on an empty line's text stay attached to that line.
  A referenced object with no data or preview retains its frame and animation target with a warning.
  Impress keeps these through a save when the frame has an empty text box.
- [x] Embedded and linked objects carry the icon setting (`draw:ole-draw-aspect="4"`) into PPTX.
  PowerPoint 2021 kept the setting and the worksheet bytes in six generated presentations with or without previews.
- [~] `smil:keySplines` (in one document of the corpus), filters of times, effects that follow physics (`libo-physics-…`), and the old `presentation:animations` of
  OpenOffice 1 (in none): not played
- [x] Films and sounds begin with their slide, as LibreOffice plays them (seen in the states of its players); `Loop`, `Mute` and `VolumeDB` both ways. Here those with an effect that
  starts them wait for it, and one of ours that waits for a click is written with such an effect; LibreOffice does not wait
- [~] Compared with recordings of LibreOffice's shows, one slide for each effect and transition it offers: see "Shows beside LibreOffice's" below
- [x] Tables with styles (`table:table-template`, in older files named by `text:style-name`), merged cells and borders. `[~]` Styles have one part for a cell: looks at the corners and the outer lines of a style come out nearly. A style that goes by the theme is written once for each theme that it is used with
- [~] A solid table background is written into the cells that let it show through (tdf#127237). PowerPoint 2021
  kept the colors after conversion through ODP. The background becomes individual cell fills.
- [x] Pictures with cropping, tiles and mirroring, and changes of color, video and sound with their settings, links and actions, comments, custom shows, how the show runs
- [x] An `office:name` on a text link stays separate from its label and destination and becomes a tooltip in PPTX.
  The clickable area of a link on a group or one of its pictures follows the linked object through conversion.
- [x] Links to shapes retain the name in ODP. If the name identifies a single slide, the show jumps there.
  PowerPoint 2021 reported the expected destination slide ID in generated PPT and PPTX files for both text and shape links.
- [x] Comment text keeps spans, repeated spaces, tabs and line breaks. Replies preceding their parent stay linked even after resolving the thread. PowerPoint 2021 ignored
  comments in the generated .odp with either `office:annotation` or `officeooo:annotation`. LibreOffice read both comments of the latter.
- [x] A start page overrides a named show (ODF 1.4 §19.423). A range ending before the last slide is written as a named show, as checked with PowerPoint 2021
  and LibreOffice. In that show's list commas separate page names (§19.408), so a comma within a listed page name becomes a semicolon with a warning.
  Duplicate show names get distinct suffixes when needed. Links from shapes and text preserve literal percent escapes in page names.
  On 2026-12-26 all 954 readable presentations and templates kept their comment texts, replies, resolved state and play order when saved, both as opened and
  after adding a thread and a shorter show where possible (345 shows). One more archive had no OpenDocument content.
- [x] Text in shapes: columns, autofit, vertical text, insets, bullets, hyphenation, automatic color by what is behind it; fitted and curved text (Fontwork)
- [x] Slide numbers, slide counts, slide names, author and four file-name formats remain fields in ODP and PPTX.
  PowerPoint 2021 displayed the saved values of the slide name, count, author and file name in a generated PPTX.
- [~] Hanging paragraphs in lists of LibreOffice's kind, equations within a line of text (written as linear text)
- [-] Named graphic styles: shapes get what they say. Layers of the user are left out, and that is said; what is on a hidden one is hidden. Glue points of the user's own are lost
- [x] Guides of slides and notes (`SnapLinesDrawing`, `SnapLinesNotes`); shadows of letters
- [-] Handout pages are kept, not shown
- [x] Text for East Asian scripts has the size, weight and slant that all levels of styles say for it
- [x] What a presentation has and OpenDocument has no words for is said when it is saved (`core/odf/losses.ts`, `slides/odp/losses.ts`): sections, the number of the first slide, guides of masters, prompts in words of one's own, slides that do not go on at a click, transitions without a name here,
  letters on top of each other, tiles that are mirrored, links for the mouse above a shape
- [x] All layouts are written, each as a master page like in LibreOffice, whether a slide uses them or not. `[-]` Styles of tables that nothing uses are left out

### Shows beside LibreOffice's

One slide for each of the 88 transitions, 112 entrances, 92 exits, 34 emphases and 64 motion paths that LibreOffice 26.8 offers (`share/config/soffice.cfg/simpress`), its show recorded
at 25 frames a second and laid beside ours, moment by moment; those that differ most were looked at. What moves goes the same way, over the same path and in the same shape. What stays:

- [~] LibreOffice pushes, covers and uncovers at an even pace, ours go at PowerPoint's; its combs have more teeth; a fade through white is white sooner here; `fourBoxWipe` grows from
  four corners there and as one plus here
- [-] Snake and spiral wipes of slides, which its own menu does not offer: a fade. Those of shapes play
- [~] The transitions that it draws with OpenGL could not be recorded: they go by their names, in depth
- [~] Effects on the letters of a shape (`anim:iterate` with a shape for its target): ours leave the shape where it is, LibreOffice moves it too. On those of a paragraph both do the same
- [~] Three exits (box and splits, outward) last their time here; there the shape is gone at once. Colors that change by hue go wrong there
- [x] Sounds of transitions, by the states of LibreOffice's players: they begin with the slide, go on over the next ones and end where one says so, in ours too. `[~]` How loud they are was not measured

### What makes pages differ from LibreOffice's

Of 198 presentations, templates and flat files 100 are as good as the same, 71 near and 27 clearly different, which is by:

- [-] The last LibreOffice against what the file says: bullets of OpenOffice 2, color profiles, insets larger than their shape, a file without any styles (it has its own)
- [~] The first frame of films (it plays them, we show their picture or none), buttons of forms with pictures, tables whose rows it stretches to the frame, templates for tables from Lotus Symphony
- [~] Fonts for scripts that are not at hand there or here; space between letters after the last one; equations a little wider; legends of charts a little closer
- [~] Centered blocks whose first line hangs, lists aligned by Calligra
- [ ] To go on from here: `./dev small node tools/compare/run.ts slides --format odp --format otp --format fodp --format flat-odp --sample 200 --sheet 30` (89.5 on 2026-12-26). The worst were
  `tdf119246.odp` (measures, corrected since), `formula.fodp`, `tdf168109.fodp`, `form-image-link.fodp`, `tdf150966_hugeInset.odp`, `tdf168135.fodp`, `km/prs-novelty.otp` (its bullets corrected
  since; what is left are words with spaces of no width), `original-doc.odp` and `Tdf112594.fodp`. How LibreOffice plays its effects was recorded by hand, with Xvfb and ffmpeg; there is no script for it here

## Shapes and charts, wherever they are (§10, §11)

- [x] Single-path connectors keep both attachments, labels and bends or curves when saved to OpenDocument, including paths whose ends are inside the bounding box.
- [~] Automatic connector glue on slides follows the endpoint when it matches a preset site in the same group.
  Explicit indices take precedence. Unmatched automatic endpoints still use the first site.
- [x] Vertical clipping in `style:overflow-behavior="clip"` keeps the hidden lines editable through a save.
  A generated example in PowerPoint 2021 retained both connector attachments and hid the two overflowing lines
  on open and after saving and reopening PPTX.
- [x] Rectangles, ellipses and their parts, lines, polylines, polygons, paths, regular polygons, connectors with glue points, captions, measures (written as paths), custom shapes with their formulas
  (`draw:enhanced-geometry`), groups, frames, page thumbnails; turned, sheared and mirrored; names, titles and descriptions
- [x] Custom shapes turn about the same center when mirrored. A single reflection reverses the angle between Impress
  and DrawingML. All four combinations of reflections were checked against Impress and on saving as ODP and PPTX.
- [~] Handles and guides of custom shapes that are none of the presets are not read: such a shape keeps its form when it is edited
- [x] Depth of custom shapes (`draw:extrusion…`) with its direction, turning, color, light and material. `[-]` Bevels, contours and the newer lights and materials: there are no words for
  them here, so of a body its depth stays and of a shape with nothing but bevels the shape
- [~] Shapes in three dimensions (`dr3d`): kept, and shown as LibreOffice's picture of them where there is one
- [x] SmartArt is written as the shapes it is made of
- [x] Charts: bars, lines, areas, pies, rings, points, bubbles, nets, stocks, combinations, 3-D views; axes, two of each; titles, legends, labels, trend lines, error bars, data tables, drop lines; formats of
  numbers; data in the chart and in the sheet
- [x] Titles and labels of charts in several looks and lines, labels with fields or with the words of cells (written as the words they show), entries that the legend leaves out, colors and fonts of a
  chart's own theme, shapes in charts
- [x] Charts of files before OpenOffice 3, whose series are only said by a range
- [x] Categories for series in rows run across the table. Repeated labels keep their positions and several header rows supply levels, as columns do for series in columns.
- [~] Not taken over: `chart:symbol-image`, `chart:mean-value`, steps between points, `chart:group-bars-per-axis`, series without a name where LibreOffice makes one up; axes with 'auto' whose
  dates are texts; a subtitle is a second line of the title; the places that titles and subtitles say for themselves (`tdf108022.odt`, `tdf107626.odt`: the subtitle stands too high)
- [-] Series and categories that the filter of a chart hides, bars between lines, titles over the plot area, round corners, shadows, and the kinds that Office has had since 2016 (written as columns): said when it is saved. A pie with a second one beside it is written with LibreOffice's `loext:sub-pie` and `loext:sub-bar`; not seen yet that it takes how they are split
- [x] Formulas: MathML, and the StarMath text beside it that LibreOffice wants

## Where we differ from LibreOffice, on purpose

- Files that OpenOffice 2 wrote have bullets where its styles say so (`text:enable-numbering`); LibreOffice 26.8 shows none
- Color profiles (ICC) in pictures count. LibreOffice passes over them
- `fo:padding` for all sides, list styles among the common ones for lists in shapes, and list levels with `label-alignment` in shapes hold as the standard says
- Documents of Word, written as text documents, are laid out as Word does it where LibreOffice's own import is known to do something else: the space above a paragraph after a page break, the
  larger one of two spaces, the edge of tables in documents of Word 2010, the size of fields' results
- Text in shapes has the common styles that it names. LibreOffice only takes what automatic styles say themselves
- Values of number formats in form controls are shown without the format; dates as in ISO 8601
- Templates are opened as documents: dates stay, and placeholders are shown
- Shapes and formulas are written so that their paths are there twice, once as every program knows them and once with LibreOffice's words (`drawooo:enhanced-path`). Files with thousands of
  small shapes grow by that, up to half as much again; all others get smaller

## Where what we write is not as the schema has it, on purpose

LibreOffice writes and reads these, and there is no other way to say it: `draw:display` on shapes, `anim:animateMotion` without `smil:attributeName`, `vertical-outline` among the kinds of placeholders, `draw:fill` and what goes with it for pages, headers and footers,
headings in shapes, lists that begin at 0, `style:hyperlink` for links of cells with numbers

## To go on from here

- [ ] Documents of Word written as odt, both opened in LibreOffice, the share of words in the same place (within 1.5 points): `Summary_of_Science.doc` 0.99, `continuous-endnotes-move-backwards.doc` 1.00, `0314-doc.doc` 0.89
  (17 points too low from "Project" on page 5), `Template.doc` 0.71 (see text boxes above), `docSlovak.doc` 0.35 (lines 107.92 % high here and 107 % there, which adds up), `101_fdo#72884.doc` 0.32 (spaces that are 1.5 points wider in one
  style, from "3." on page 1), `0035-doc.doc` 0.18 (everything 1.6 points too low, by the header)
- [ ] What gets lost on the way, `./dev small node test/losses.corpus.ts <format> [--as <format>] --sample <n> --from <k>`. Done: the words of 300 xlsx and 300 pptx (none missing in pptx; in xlsx 533 in 5 files, all cells of which are kept; in three it is Excel's own notice for older versions, "This chart isn't available in your version of Excel" and "Your version of Excel allows you to read this threaded comment":
  `SimpleHistogram.xlsx`, `backward_slash_part_name.xlsx`, `numbers.strict.xlsx`, `sample-mobile/sample.xlsx`, `CommentsTemplate.xlsx`), 200 doc as odt (nearly all are switches that only Word knows; `section.grid` in 133 files was
  not judged) and 200 doc as docx (`001885.doc` loses a space in "A  Appraisal", `Bug50936_1.doc` the outline that text goes around). Not run: `xls --as ods`, `xls --as xlsx`, `ppt --as odp`, `ppt --as pptx`,
  more of xlsx and pptx, the numbers of lists of doc and docx in odt beyond the 68 documents above
- [ ] Several backgrounds of pages in one document become one in docx, and nothing says so (`foreign-v8.odt`)

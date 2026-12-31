# Showing presentations (`slides/resolve`, `slides/layout`, `slides/animate`, `slides/show`)

How we know: `./dev node tools/compare/run.ts slides` lays our pages beside LibreOffice's; `tools/drawing/thumbnails.ts` lays
first slides beside the thumbnails that PowerPoint itself put in the files, small as they are; heights of text boxes that
PowerPoint fitted to their text say how high its lines are; `test/diagrams.corpus.ts` compares SmartArt that we lay out with
the shapes that PowerPoint saved for it; `test/slides.corpus.ts` paints everything there is and looks for crashes and slow slides;
`test/slides-speed.corpus.ts` lists the presentations that take longest to open, to show and to save.
Processor time of the 300 largest .pptx of the corpus on a busy server: half open within 0.23 s and are saved within 0.18 s, the first
slide is painted within 8 ms, 99 of 100 open within 3 s, are saved within 2.4 s and show their first slide within 0.11 s. The slowest
are so by the amount of their XML, some 0.3 s to open and 0.2 s to save for each MB: 130 slides with 22 MB open in 6 s, only the first
of them (`read(data, { first: 1 })`) in 1.2 s. Nothing in them stands out; next come drawn paths, SmartArt without shapes, embedded fonts.

## What a slide inherits (`resolve/`)

The first lookup builds only the part of the slide index it needs. Each layout and master keeps its first matching
placeholder by index, type and kind. In `test/slides.speed.ts` on server2, the median CPU time to number 10,000 slides
fell from 838 ms to 4 ms. Matching 81,550 pairs of layout and master placeholders among 480 shapes fell from 696 ms
to 27 ms. The results matched the previous searches for 32,154 generated lookups and 1,297 shapes on 373 real slides.

The Office score for `PPTX_Group.pptx` is 69.6. PowerPoint's PDF outlines the two rotated labels, so its text
extractor sees only one word. TenOffice keeps all three searchable. Both rotated labels were within one pixel
of PowerPoint's positions at 96 dpi.

- [x] Placeholders find those of the layout by index, titles, dates, footers and numbers by kind, and those of the master by kind
- [x] A rotated title on the master carries over to slides added after saving and reopening PPT, PPTX, ODP and FODP
  ([OpenOffice, Debian #582147](https://bugs.debian.org/582147)). LibreOffice 26.8 also draws the same 34° title in all four exports.
- [x] The placeholder of the layout is the first with the same index, whatever its kind, and none is 0, as in PowerPoint 2021 (30 pairs measured). It matters for files of
  LibreOffice, in whose layouts title and text both have none
- [x] One that says neither kind nor index takes after the title; content whose layout has no place for it takes after nothing there
- [x] Place, geometry, fill, line, effects, text body, each part from the nearest that has it; a style of the shape's own before what it inherits
- [x] Text: master's style for titles and content, layout, shape, paragraph, run. Other text boxes go by the presentation's defaults, tables by the master's "other" style
- [x] Theme fonts by the script of the text and its language, theme colors through the color map, overrides of both by slide and layout
- [x] Missing Bitstream Vera faces use Calibri, or Cambria for a Roman face outside the theme in .ppt. Missing LiSu (隶书) uses Microsoft YaHei.
  Checked by text widths and PDF exports from PowerPoint 2021. On 000995.ppt the share of words on the right line rose from 89% to 99.9%.
- [x] Table styles: those in the file, PowerPoint's own by their ids; without an id "No Style, Table Grid"
- [x] Backgrounds, with the color given to one of the theme's
- [x] Gradients shaded from the title (`shadeToTitle`) spread from its box on screen. In a PDF they spread from the point that divides the page
  in proportion to the margins around the title. Checked against PowerPoint 2021 PNG and PDF exports of ten slides in both PPT and PPTX.
- [x] Shapes of layout and master behind the slide, unless hidden. Their placeholders are patterns only
- [x] Notes pages, with the slide in its frame; a master is made up where there is none

## Slides as scenes (`layout/`)

- [x] Slides, layouts, masters, notes pages, some shapes alone; hidden slides are left out of `pages`
- [x] Pages for printing (`pages.ts`): slides with a frame or without, each with its notes, handouts of 1, 2, 3 with lines for notes, 4, 6 and 9, line by
  line or column by column, on their master and with their own page number; hidden slides if asked for. What the author chose is read and written (`p:prnPr`)
- [x] Slides in gray and in black and white (`colors`), as `p:prnPr clrMode` asks for it
- [-] An outline to print: that is a text
- [x] A shape is painted once and again only when it, or what it takes its looks from, has changed
- [x] Fields: slide number, date and time in PowerPoint's thirteen ways and the text's own language. Without a `now` the text in the file shows
- [x] Empty placeholders: their prompts only for those who edit (`prompts`), their fill and line for everyone
- [x] A picture placeholder's custom outline leaves holes where two contours of a path overlap. Clicks pass through those holes
  and the interiors of paths with no fill, also in the editor. Verified on generated slides with PowerPoint 2021 before and after saving.
- [x] PowerPoint 2021 stretches justified lines up to a manual break, centers a single word there and a single
  letter on a distributed line, and leaves lines without wrapping alone. Both vertical justification modes put
  text at the bottom in shapes and table cells. Checked in three generated presentations.
- [~] Thai distribution on Thai and Latin lines. Lines mixing scripts still need comparison.
- [x] SmartArt that comes without shapes is laid out by its definition (`core/drawing/diagram`, see `drawing.md`)
- [x] Charts, equations, objects by their pictures; what paints them is loaded only if there are any (`loadPainters`)
- [~] 3-D: cameras, bevels and depth are flat pictures of them (see `drawing.md`)

## Where things are

- [x] What is at a point, through groups, of turned and mirrored shapes: inside, on the outline, on the text, in which cell
- [x] Carets, also slanted ones, selections, the nearest place in a text, line up and down, start and end of a line, in cells from row to row
- [x] Frames, bounds, edges of rows and columns. Handles are in `core/drawing/paint/hit.ts`
- [x] How far text has to shrink, how high its shape has to grow

## Animations (`animate/`)

- [x] Steps by click, what plays with and after them, steps of shapes that are clicked themselves
- [x] The time tree: delays, repetition, pace, reversal, time filters, ends of other nodes, what follows an effect, until the next click
- [x] Entrance, exit, emphasis and motion paths, by playing their behaviors, not by their names: whatever a file defines plays
- [x] Fades, wipes and the other sixteen filters with their directions; places, sizes, rotation, opacity, colors, bold, italic, underline, font
- [x] Paragraph by paragraph, word by word, letter by letter; the shape without its text; SmartArt box by box, as files name them, or by its points
- [x] Charts by series, category or single points, after their axes, each with its effect (`animate/chart.ts`)
- [~] Lines and areas by category or point: they grow to the last point that is there, whatever the effect. Charts of older kinds, which are pictures, come from left to right
- [x] Films and sounds: whether one plays and how far it is, by commands, triggers, clicks on their pictures, and with effects (`show/media.ts`)
- [x] `rand()` comes out otherwise each time a step is played, but the same whenever, wherever and how often a moment of it is painted (`animate/chance.ts`)
- [~] Bounces at the end (`p14:bounceEnd`) of moving, turning, growing and changing values: there sooner, then past the end and back three times. How far PowerPoint
  swings is written nowhere, and no document of the corpus has one
- [x] What leans over (`xshear`). Colors that change by keyframes jump, as all files that have some say (`calcmode="discrete"`)
- [x] Animations of the master, then of the layout, then of the slide, their steps in one row (`animate/inherited.ts`). What a pattern's placeholder does the slide's
  own does, text by the levels of its paragraphs, unless the slide says no (`showMasterPhAnim`). Two decks of the corpus have some, neither with a picture of it
- [-] The templates by level that PowerPoint writes beside them (`p:tmplLst`): they say the same again, and are kept
- [x] Transitions: all of 2007 as PowerPoint plays them. Circles and wheels are round, whatever the slide's sides. A random one is another one each time in a show, and a fade elsewhere
- [x] A 63-slide presentation compared omitted options with two explicit choices each in PowerPoint 2021. Its default
  effects match Warp out, horizontal Doors and Window, and diamond Glitter.
- [x] Those since 2010 that turn, fold or shatter the slide in depth, 24 kinds from cube to shred: the slide in pieces, each a strip or a tile on a surface
  under a perspective, drawn by the canvas alone (`animate/depth.ts`, a table of one short function each; loaded only if a slide has one). `[~]` The way they go is ours by
  the descriptions and pictures of PowerPoint's, which no reference here can play. `prestige` stays flat
- [~] How smooth they are is only measured without a graphics card (1920 × 1080, in Chromium on a busy server): 27 to 33 frames a second. WebGL drew the same there no
  faster (16 smoothed, 42 with jagged edges), which is why there is none. That it is 60 with a graphics card is likely, and not seen
- [~] Transitions and effects of LibreOffice against recordings of its own shows (`docs/checklist/odf.md`)
- [x] Morph: shapes with the same name, id, picture or text move, grow and turn; where they look different one fades into the other. By word or letter each
  goes from where it was to where it is now, as often as both texts have it

## The show (`show/`)

`./dev node test/show.browser.ts` plays a deck that has everything in Chromium, and any others with the frames counted and the clicks
timed. Ten decks with transitions, on a busy server without a graphics card, 3 s after each slide or step before the next click: 56 to
60 frames a second in the nine that move. The longest wait for a frame was 22 to 30 ms in five of them, 41, 56 and 60 ms in
three (on one or two slides of each), and 130 ms in `transition_no_orientation.pptx`. But for that one, every click was answered within
66 ms, the first ones too.

- [x] Transitions without a halt at their beginning: what the next click needs is painted before (`rehearse`), a slide at rest is one picture before, during
  and after a transition, and the clock of a click runs from its first frame
- [ ] From a slide that still moves to the next one, by a click or by itself: nothing is prepared then, for that would halt the movement. Where
  pictures are costly this takes long: 160 to 370 ms in `transition_no_orientation.pptx`, whose titles have blurred reflections. Its slides never
  come to rest: they move for 25 to 28 seconds and are to go on after 15
- [x] Large soft glows and shadows are blurred on a small canvas and drawn large, which is not seen
- [x] Forth and back through steps and slides, first, last, by number, the one seen before; hidden slides are passed over but can be gone to
- [x] A click ends what still moves; a slide that takes no clicks (`advClick="0"`) still takes them for its animations
- [x] Slides that go on by themselves, once their animations have played; loops, kiosks, a range of slides, a custom show and back from it
- [x] Custom shows advance through repeated slides, including consecutive visits and returns from links. PowerPoint 2021
  kept the show order, hidden slides and link actions in seven generated decks. TenOffice played the saved copies and
  passed 1,944 combinations of slide order and visibility with forward, backward and timed navigation.
- [x] Links in text, on shapes and on what is behind the slide, to slides, custom shows and the outside; action buttons; what the pointer does by passing over
- [x] Steps of shapes that are clicked themselves, again and again
- [x] Black and white screens, pausing with films and sounds standing still
- [x] Films in their pictures, with their beginning, end and volume, looping; sounds of transitions, of effects, and those that go on for some slides
- [x] Films and sounds that fade in and out, films over the whole screen, and bookmarks in films that start effects (`p14:bmkTgt`)
- [x] Before a film plays, its picture in the file; while it stands, seeks or begins again, its last frame, never the picture for a moment
- [x] The same beside a show, on a slide in an editor (`playingBeside`, `withFilms`): one film or sound by itself, with a place to go to and from
- [x] In real browsers: `./dev light node test/media.browser.ts` plays a click, a start by itself, a cut, fades, a volume, a bookmark, loops, and a sound over two slides in
  Chromium, Firefox and WebKit, and looks at the pixels of the films and the state of the players
- [x] The loop check waits for the first frame of the current clip, since Firefox can still show the previous one
  while seeking. Passed 30 successive Firefox trials and the full media test in all three browsers on 2026-12-26.
- [x] How an application does that is in `test/app/show.ts`: it rehearses as soon as nothing moves any more (`isSettled`)
- [x] For whoever speaks: the present slide, what the next click brings, the notes, the time, how many slides and steps there are (`progressOf`), a spot of light to point with (`point`)
- [x] A second window needs nothing but the state, which is plain data: `test/show.browser.ts` has two that follow each other, through steps, black screens and pointing
- [~] Films in other formats than the browser knows (avi, wmv, asf) stay pictures. Links to programs, macros and other files are the application's to refuse
- [-] Pens, recording, subtitles: an application's affair
- [-] Sounds that a click on a link or a shape makes besides what it does (`a:snd`, `presentation:action="sound"`; three files of the corpus): kept, not played

## Where we go by PowerPoint and not by LibreOffice

What PowerPoint does is known from its thumbnails and from sizes that it saved.

- Lines are 1.2 times the size apart whatever the font; LibreOffice takes the font's own measures
- Superscript and subscript have two thirds of the size, and leave the line as high as it was
- The font scale and line spacing that a file says (`a:normAutofit`) hold. LibreOffice fits the text again, with other results
- Text that is not to wrap (`wrap="none"`) runs on in one line, off the slide if need be
- Properties of characters under those of a paragraph (`a:pPr/a:defRPr`) do nothing
- Letters have reflections and other effects of their own
- A first line's bullet goes where the indentation says, also left of the box, and tabs count hanging indentation as a stop
- Compound lines are drawn as such. Table styles that are PowerPoint's own are known, not only those that are in the file
- The number of the first slide may be 0. Dates keep the text in the file unless the application says what day it is
- An empty placeholder for a table is not a table; LibreOffice shows a green one
- A presentation without slides has no pages; LibreOffice adds an empty slide
- A title whose master has none stands in the middle of its box
- A gradient by a path that does not say where it ends (`a:fillToRect`) ends in the middle

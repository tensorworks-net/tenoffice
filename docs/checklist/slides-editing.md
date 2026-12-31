# Editing drawings and presentations (`core/drawing/edit`, `slides/edit`, `slides/input`)

What PowerPoint's own commands do, by its ribbon, its panes and its mouse, as functions that give operations ("Editing" in
architecture.md). Drawings are edited alike on slides, on sheets and in texts. An application gives its `DrawingOptions`; for
slides that is `onSlides(presentation)`, and what any command gives goes through `settled`, which adds what has to follow;
with `fitting(environment)` of `slides/layout` it also fits text.
`slides/edit/edit.fuzz.test.ts` tries all commands at random on small presentations, alone and by two people at once;
`test/slides-editing.corpus.ts` on the presentations of the corpus, which are then written and read again.

## Drawings: insert, copy, delete

- [x] Shapes by any preset or path, text boxes, lines, arrows and connectors, tables, charts, groups
- [x] Pictures, as large as the file says and no larger than the room; a file that is there already is used again
- [x] Videos and sounds with a picture to show for them, with their player in the show
- [x] Freeforms drawn point by point or by hand (`drawn`)
- [x] Duplicate, with ids of their own, connectors and animations among the copies
- [x] Delete: groups left empty go, connectors let go of what is gone, animations and comments forget it
- [x] Charts: put in, placed and deleted; everything else about them is in charts-editing.md
- [x] SmartArt, from nothing or from a text; see below
- [x] Equations: written among the words of any text, or with nothing selected in a box of their own that is as large as they are; see below
- [x] Ink: a pen and a highlighter that write stroke by stroke, and an eraser that takes strokes away (`pointer/modes`). A stroke is a freeform with round ends,
  so every program shows it, and all commands for shapes are for it
- [~] Of pens how hard they are pressed is not kept. Ink that PowerPoint made is placed, copied and deleted as a whole; its single strokes are not erased
- [ ] Objects of other programs and 3D models: kept, placed and copied, not made
- [-] Icons, stock pictures, screenshots: for the application to get, and then pictures

## Place, size, order

- [x] Move, nudge, resize by any of eight handles: in proportion, about the middle, several as one, turned, mirrored when dragged past the other side
- [x] Exact place and size, rotation about each middle or that of all, mirrored
- [x] In groups all distances are those of the page, and groups close around what is in them
- [x] Group, ungroup. SmartArt becomes a group of its shapes, as it looks now
- [x] To the front, to the back, one step either way, several keeping their order
- [x] Align and distribute, to each other or to the slide
- [x] Snapping to edges, middles, guides, the grid, equal gaps, with the lines to show
- [x] Locks: position, size, proportions, rotation, grouping, points, handles
- [x] Handles of the presets (all of them tried), points of shapes: move, add, take away, lines and curves, smooth and corner, open and closed
- [x] Connectors: glued to sites, following their shapes, bent as the sides they leave and arrive on ask for
- [~] Connectors do not go around shapes in their way, only around the two they join

## Looks

- [x] Fill, line, effects, theme style, 3D: only what is new is said, and what the style had is kept when one effect of several changes
- [x] Another shape with everything else as it is; text box properties: margins, anchor, columns, direction, wrapping, fitting, WordArt's bends
- [x] Copying the format of a shape onto others, with that of its text
- [x] Pictures: cropped by handles, to a shape, to proportions, to fill or fit; replaced; reset; opacity and recoloring
- [x] Alternative text, decorative, title, name, hidden, links and actions
- [x] Corrections, recoloring, a transparent color and artistic effects; merging shapes; drawing by hand: see `drawing.md`, also for what is open there
- [~] Removing the background of a picture: plain ones only
- [ ] Compressing pictures

## Tables

- [x] Rows and columns: insert, delete, move, also where cells are merged across them; widths, heights, all the same
- [x] The height of a row is the least that it has, and its text makes it higher; the frame is as high as all of them are, as PowerPoint writes it. So a table that is sized or
  whose rows are moved goes by what is seen (`Fitting.rows`)
- [x] Merge, split, take apart; whole rows, columns and tables selected with all of every merged cell
- [x] Fill, borders by side, diagonals, margins, anchor, direction of text; table styles with their options, and clearing
- [x] Pasting a table from HTML as one

## Text (`core/text/edit` with what slides know)

- [x] All of the common commands. What is in force comes from the shape, layout, master, theme, table style
- [x] In shapes, cells, notes, over several shapes or cells at once
- [x] Levels in and out, bullets and numbers on and off as the level has them, larger and smaller in PowerPoint's steps, formatting cleared
- [x] Fitting after every edit: text that shrinks, shapes that grow, with the connectors that follow
- [x] Find and replace on slides, in groups, tables and notes, and in layouts and masters if wanted; next and previous
- [-] Text in charts is not found, as in PowerPoint
- [x] Size, color, bold and the like given to an equation as a whole are those of all its letters and signs, on the slide and in the files; the font stays that of formulas (`core/math/dressed.ts`)

## Merging shapes (`core/drawing/edit/merge`, an entry point of its own)

- [x] Union, combine, fragment, intersect, subtract, on shapes, texts and pictures, with the look of the first
- [x] Curves stay curves; outlines that touch, coincide or cross themselves; areas add up in random tests
- [x] More than 5000 fragments or 20,000 curves are refused at once (`tooMuch`), before they take time or memory
- [x] For a button on slides, with the letters of texts and WordArt: `merging` of `slides/input/merge`, loaded when it is used

## SmartArt (`core/drawing/edit/diagram`, an entry point of its own)

- [x] Texts edited in place or as an outline: Enter and Backspace make and join points; found and replaced with all others
- [x] Points added after, before, above, below, as an assistant; removed alone or with what is below; promoted, demoted, moved, dragged
- [x] 25 layouts of our own making (`diagram/layouts`), laid out as PowerPoint does; all 38 sets of colors; 12 of the 14 styles
- [~] PowerPoint's gallery has about 150. The 25 are 53 of 100 diagrams in real files (530 in 275 of 22,674 files, December 2026); each of the others is 2 to 4 of 100 at most, the
  most common of them those with pictures in them. If a file has one it is laid out and kept, but it is not to be chosen
- [-] "Brick Scene" and "Metallic Scene": no file that we have says what is in them
- [x] Right to left, how branches of an organization chart hang, looks of single points, all changes reset
- [x] From a text to a diagram and back; to shapes
- [x] Written as Office does: points, the boxes the layout made of them, a drawing of them for other programs. In files of slides, texts and sheets
- [x] Two people in one diagram: levels and points are put right again
- [ ] Moving or resizing a single box by hand, texts on arrows, pictures in points: kept if a file has them, no commands

## Slides

- [x] New from a layout with its placeholders, the layout that comes after a title slide; duplicate, move, delete, hide, rename
- [x] Another layout: placeholders go to those of the same kind, then of a like kind; empty ones that have no place go, full ones stay where they were
- [x] Reset, background of some or all, hiding what the master shows
- [x] Empty placeholders: prompts are the layout's; pictures, tables and charts go into the first that is for them; a full one that is deleted is empty first
- [x] Sections: add, rename, remove with or without slides, move, remove all; they follow every move of slides
- [x] Size of the slides, with contents to fit, to fill or as they are
- [x] Outline: titles and bullets as text, edited and put back with formatting kept where the letters are; from plain text; a slide split in two and joined
- [x] Notes, with the notes page made when it is needed
- [x] Date, footer, number, headers on notes: on some slides, on all, not on title slides
- [x] Custom shows
- [x] Comments: on a slide, a shape, a stretch of text; answers, resolved, deleted with their answers; authors
- [x] Nested replies follow the original comment, even in reverse order. Repair removes the whole chain if its parent vanished
  and breaks cycles without losing comments. Each reply chain is followed once.
- [~] Guides and settings of the show are plain properties, with no commands
- [-] Zooms, summary slides, recording, cameos

## Design

- [x] Colors, fonts, effects or all of a theme, for the masters of some slides or of all
- [x] Design of another presentation for some slides or all, layouts matched by kind and name
- [x] Masters: duplicate, remove, rename. Layouts: add, duplicate, remove, rename, move, their placeholders
- [x] Shapes on masters, layouts, notes and handout masters by the same commands as on slides
- [-] Designer's suggestions

## Animations and transitions

- [x] The list as PowerPoint shows it, from the tree that files have, and back without touching what stays
- [x] Add, several at once, by paragraph with its build, at a click, with, after, at a click on another shape; remove, move, time, trigger, delay
- [x] Copied with shapes and slides, given from one shape to others
- [x] The gallery (`slides/edit/effects`): 51 entrances and as many exits, 31 emphases, 64 motion paths and one's own, play, pause and stop, with the directions and the color, angle, size or path that each takes. Each has been played by `slides/animate`
- [~] As PowerPoint writes them: compared with the presentations of the corpus (`test/effects.corpus.ts`), of whose 13,963 effects 13,014 are made alike. Of the kinds among the others an example each was looked at: random effects, numbers that are not in use, files of other programs, and the same said another way. No file there has the entrances Flash Once, Drop, Center Revolve, Sling and Flip, the emphases Bold Reveal, Color Wave, Complementary and Contrasting Color, Desaturate, Grow With Color, Style Emphasis, Blast, Wave and Shimmer, and many of the exits and paths: these have PowerPoint's number and look like it as far as is known, but may differ in how they get there
- [ ] "Random Effects": nothing is drawn by lot. Files that have it say what it came to, and that is kept
- [x] A text by paragraph down to a level, backwards, by itself after some seconds, all at once; by word or letter
- [x] A chart by series, category or single points, its axes first or there from the start; SmartArt by point or level, with its arrows. New series, categories and points come in their turn, and what is gone is forgotten
- [x] What is on a shape taken into pieces later, and put together again (`setPieces`)
- [x] Another effect or direction for one that is there, smooth start and end or a bounce at the end, there and back again, repeated, rewound; dimmed or hidden afterwards, at once or at the next click
- [x] Transitions with their options, time, sound and going on by itself; for all slides

## The pointer (`core/drawing/edit/pointer`, for all applications)

- [x] A click, Shift or Ctrl for more, a rectangle around them, the same again to go into a group
- [x] Moving, sizing, turning, the yellow handles, the ends of lines and connectors, with Shift, Ctrl and Alt as in PowerPoint (on a Mac, its keys)
- [x] Aligned with edges and middles of the others, the slide and its guides; at the same distance from its neighbors as they are from each other; as wide or
  as high as another when it is sized. Lines and measures say so while it is dragged
- [x] Seen while it is dragged as it would be; done once, when it is let go of. Escape calls it off, and what others change meanwhile is in it
- [x] Drawing shapes, text boxes, lines and connectors, from corner to corner or with a click, one or several; by hand (`scribble`)
- [x] From click to click, corners or a curve (`pointByPoint`): closed by a click on the first point, ended with a double click or Enter
- [x] The parts of a chart: a click takes a series, the next one a point; title, legend, plot area, labels and shapes dragged and sized; the arrows from part to part (`core/chart/edit/pointer`)
- [x] Ctrl+D again puts the next copy as far away as the last one was moved, and what is copied by dragging is aligned with what it is a copy of
- [x] The points of a shape and their curves, the crop of a picture and the picture behind it (`pointer/modes`)
- [x] Cursors, turned with the drawing; the grips as a scene, as large at every zoom
- [x] Two fingers size, move and turn what is selected (`pinch`); one is told to `point` as a mouse is

## Working on slides (`slides/input`, the list of slides in `slides/input/overview`)

- [x] The caret by the pointer and by keys, line by line, from cell to cell; words, paragraphs; text, cells or drawings selected
- [x] Typing into a selected shape, Enter, F2 or a double click to go into its text, Escape out of it, Ctrl+Enter to the next placeholder
- [x] Tab: the next cell, with a new row at the end; deeper in a list; Backspace takes the bullet first
- [x] SmartArt written in as it is shown: each text is that of its point, Enter makes a new one, and the arrows lead from point to point
- [x] Empty placeholders are clicked into wherever they are, also if their prompts are not painted
- [x] Equations: `input.newEquation` or Alt+=; what is typed is built as one goes, the keys and the pointer go into it and out again, buttons for structures and signs work
  through `input.onEquation`. The same in Word and in the shapes of sheets (`core/math/edit/insert.ts`)
- [x] What is typed right after pasting, or while the editor for equations is being loaded, waits and comes in its order (`core/text/edit/input/order.ts`);
  so do copying and cutting, by the clipboard that browsers have for what comes later
- [x] Arrows, Tab, Delete, Ctrl+D, Ctrl+G and the others for drawings; edges of rows and columns
- [x] Lists from `* `, `- `, `1. `, `a)`, `(i) `, but not in titles, and the corrections that Word has (`input-rules.ts`)
- [x] Copy, cut and paste of text, cells, drawings and slides, of our own and of other programs, pictures too; cells into cells, the table growing
- [x] What was pasted can be pasted anew with the looks that it had, or only as words (`input.pasted`, `input.pasteAs`), as the button beside it does in PowerPoint; slides in the list of them too
- [x] Slides: arrows, Shift and Ctrl to select several, Ctrl and arrows or dragging to move them, with Ctrl to copy; Enter, Delete, Ctrl+D
- [x] Selected text dragged elsewhere, with Ctrl a copy of it (`dropText`)
- [x] Parts of a chart that is selected chosen by the pointer and the arrows, changed by buttons (`onChart`), taken away with Delete
- [x] Titles and labels of charts written in where they are, with a click on the one that is selected, Enter or typing, and formatted like other text.
  Entries of the legend and categories are cells of the chart's data, and changed there, as in PowerPoint
- [x] Fingers and pens (`core/text/edit/input/touch.ts` for all applications): a tap is a click, one that is held takes a word and asks for the
  menu, what is selected is dragged and all else scrolls, two size, move and turn what they are on or zoom; the ends of selected text have knobs, grips
  are larger; no keyboard opens until there is text to write in; a pen is a mouse. Tried in Chromium with the touches of the browser, in Firefox and
  WebKit with touches made by hand, and not on a phone
- [x] Words that are dragged, cut or pasted bring and take their spaces along (`core/text/edit/spacing.ts`)
- [x] `input.fuzz.test.ts` has random hands work on random presentations while others change them; `test/slides-input.browser.ts` does it in Chromium, Firefox and WebKit
- [x] `test/slides-day.browser.ts` is a day's work with keys, pointer and clipboard alone, in all three: a pitch of twelve slides, a lesson with equations and a video, and a poster of 61
  shapes, made from nothing, saved as `.pptx`, `.odp` and `.ppt` and opened again. All slides were looked at in all formats. In `.pptx` they come back exactly; in the others equations among
  words become letters, SmartArt in `.odp` a group of shapes, and in `.ppt` transitions one of three speeds

## Speed

Measured by `test/slides-speed.browser.ts` in Chromium on a busy server without a graphics card: half of the times / 95 of 100, in milliseconds, from the
hand to the canvas. The browser draws every 17 ms.

| | Dragged | Sized | Turned | Written |
|---|---|---|---|---|
| One of 2,000 shapes on a slide | 17 / 33 | 20 / 31 | 16 / 34 | 21 / 24 |
| A photo of 20 megapixels | 14 / 15 | 15 / 30 | 14 / 17 | |
| A table of 40 rows and 12 columns | 15 / 30 | 33 / 47, a column | | 24 / 87 |
| A title, in 300 slides | | | | 19 / 22 |

- [x] A picture for every frame in all of these, but for a column that is made wider, which skips one now and then. The first letters in a large table take
  longer, until what stays as it is has been put aside. What is on the canvas looks the same as if all were drawn afresh, which the script checks after each
- [x] The list of 300 slides scrolls without a pause, from slide to slide takes 14 / 21, and one moved in the list 15 / 16
- [x] Very many at once: what is dragged together is drawn once and then moved (`still.ts`). On a server with three times as much to do as it has processors, all 2,000 shapes need
  14 / 33 for a picture where they needed 287 / 631, and 200 of them 10 / 15 instead of 53 / 219. One written in, sized or turned after that costs no more than before
- [~] From the hand to the canvas all 2,000 take 29 / 67 there, for 3 to 5 of 93 pictures come late: the third or fourth, for which the layers are made, takes 140 to 200 once
- [~] Once each: letting go of all 2,000 half a second, all 300 slides doubled 240 to 350
- [~] Firefox takes about twice as long, WebKit without a graphics card three to six times

## Files afterwards

- [x] What a command has done is still there when the file is opened again: `test/slides-kept.corpus.ts` does each of the 127 commands, those on charts and
  SmartArt in all their kinds, to real presentations, saves them in all three formats and compares, command by command. Of 1,386 commands on 375
  presentations of the corpus all were kept in .pptx, 1,344 in .ppt and 1,268 in .odp. What these two formats have no place for comes with a warning
- [~] Without one, a few things of .ppt and .odp are still different; they are listed by the script and are up to the writers of these formats
- [x] Other programs open them: `test/slides-saved.corpus.ts` does ten commands each to 200 presentations and has the files checked by the schemas and the
  rules that PowerPoint goes by, and opened by LibreOffice. 398 as .pptx: editing broke no rule; 200 as .ppt: one, in one file; 200 as .odp: four kinds of
  attributes in nine files that LibreOffice reads all the same. LibreOffice opened all 798, and has fewer words of five: footers, which it takes for settings
  of the page, rows of tables that are merged as a whole, and a title that is WordArt in a .ppt
- [~] In PowerPoint 2021 six real presentations were opened after random edits, and the examples (`test/office.test.ts`); nobody has looked at each edit there

## Clipboard (HTML, SVG and PNG in `slides/edit/clipboard`, an entry point of its own, for it paints and reads pages)

- [x] Slides and shapes with their pictures, files, table styles, layouts, masters, themes, links between slides, comments and authors
- [x] Into the same presentation, another, one of another size; with the design there or their own
- [x] Their own design, SmartArt too; points that are added to it there have the colors of the theme it came to
- [x] Out: PNG, SVG, HTML with pictures in it, plain text
- [x] In: text as a text box, lists with their levels, HTML with or without its looks, tables, pictures; into a text at the caret
- [x] Drawings go as drawings into texts and sheets, and come from there (`core/edit/clipboard.ts`): with the looks of their placeholders and sizes said, charts
  with their values, without links to slides. Tables go as HTML, which makes tables or cells of them
- [x] Pictures that HTML only links to come along if the application fetches them (`picture` of the inputs, or `resource`)

## Together

- [x] Two people's random commands and undos come to the same presentation, which `repair` makes valid whatever they did
- [x] Duplicate slide and shape ids get fresh numbers from a single pass over the ids in use, also when the
  largest imported number would overflow or has more digits than a JavaScript number can keep.
- [x] The same slide moved by both, typed on, or deleted while it is moved; a move undone
- [x] What a stranger sends is refused if it could not be laid out, played or written (`fits.ts`, asked by `editPresentation`). `fits.fuzz.test.ts` and `test/strangers.corpus.ts` damage presentations at random and then paint, play, repair, write (pptx, ppt, odp) and read them; `test/risky.corpus.ts` goes through a table of values that are likely to go wrong (steps too small, counts too large, names that are none)
- [x] A presentation that lost its last layout, master or theme gets those of a new one
- [x] `validate` names everything that is wrong with a presentation. Of the files in the corpus that is so for about 1 in 30, mostly two empty placeholders for the same place

## Open, for whoever goes on

- [x] `src/sheets/input/input.fuzz.test.ts` with `FUZZ=120 SEED=9000` passes at 2 GB. At seed 9115 a fill handle on hidden rows used to fill to the end of the sheet
- [ ] Letting go of 2,000 shapes takes half a second: `commit` in `core/edit/replica.ts`, a fifth of it `unescapeKey` in `change.ts`
- [ ] Copying that had to wait (`#copyInTurn` in `core/text/edit/input/editor-input.ts`) was tried in all three browsers by `test/slides-input.browser.ts`. `input`, `word-input`, `sheets-input` and `slides-day` were run before it, and not after
- [ ] SmartArt with most use in real files that cannot be chosen yet: hList7, vList4, vList3 (with pictures), hierarchy4

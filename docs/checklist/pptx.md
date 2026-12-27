# PowerPoint files since 2007 (`slides/pptx`)

ECMA-376 part 1 §19, [MS-PPTX] and [MS-ODRAWXML]. What is on slides is DrawingML, see `drawing.md`; the package and the
properties of the file, see `packages.md`; charts, see `charts.md`. How we know: `./dev node test/pptx.corpus.ts` reads,
writes and reads again every file of the corpus and compares the two; with `--out` it leaves the written files for
`test/pptx.validate.py`, which checks each part against the schemas; `test/pptx-losses.corpus.ts` compares the XML itself and
lists what became less; `pptx.test.ts` has a test for each fault that was found.

Whether PowerPoint would open a written file without asking to repair it, `./dev small node test/pptx-strict.corpus.ts` tries to
say without PowerPoint: it saves decks as pptx, checks every part against the schemas (`test/pptx.validate.py`) and what no schema
says (`test/pptx.rules.py`: unique ids, targets that exist, content types, ids of masters and layouts that do not collide, sections
that name every slide once), and leaves out what the original had already. Of 1,000 decks (500 pptx, 300 ppt, 200 odp) 3 were
refused when they were read, none crashed, and 996 have no complaint. The one that is left has a link that its original
has too, which is encrypted, so that the checker cannot see that. No version of PowerPoint has opened them.

On 2026-12-27 PowerPoint 2021 (16.0 build 20326) opened 203 of 203 generated PPT and PPTX test files, up from 158.
These included deliberately invalid settings. We checked show selections, link destinations and replies through PowerPoint's
object model. The test checks opening the files and these properties. It does not check playback of each transition.
An additional 121 generated files tested boundary values of timers, first slide numbers, ranges and wheel transitions.
PowerPoint 2021 opened 97 before the corrections and all 121 afterwards.
Another 59 generated three-slide decks tested section membership, repeated IDs, notes sizes and guide positions.
PowerPoint opened 32 initially, one with a missing slide. After the fixes it opened all 59, saved copies and reopened
the copies with the text of all three slides in order.

PowerPoint 2021 also opened, saved and reopened five generated presentations with alternate part paths and their five
TenOffice copies. The slide names, notes theme colors and custom XML payloads matched before and after saving.

## Files

- [x] pptx, pptm, potx, potm, ppsx, ppsm: read and written, and one saved as another. They differ in the type of the main part
- [x] Strict files (ISO/IEC 29500), written as Transitional ones
- [x] Macros stay in files that may have them and are left out of others, with a warning
- [x] Damaged files give what can be read: parts that are missing or no XML, layouts and masters that are not there, ids that occur twice
- [x] Parts are named and numbered as PowerPoint does; ids of slides, masters and shapes stay
- [x] Embedded fonts, custom XML, tags, printer settings, web extensions and other parts we do not know are kept, with what refers to them
- [x] Custom XML can use the usual path of the presentation, a slide or a theme. Saving moves it to a free name in the
  same folder and updates its relationships. Theme files in different folders can have the same filename.
- [-] Digital signatures: they do not outlive a change, and are left out

## The presentation (`read.ts`, `write.ts`, `settings.ts`)

- [x] Slides with their order, sizes of slides and notes, first slide number, footers hidden on titles, right to left
- [x] Masters, layouts with their kinds, notes master, handout master, a theme for each; themes and color maps of a slide's own
- [x] Text styles of masters and of the presentation; table styles, and which one new tables get
- [x] Sections; custom shows; guides of slides, layouts, masters and notes
- [x] Sections get distinct GUIDs. Custom shows get distinct names and unsigned numbers. Links and the selection follow the
  new numbers. PowerPoint refuses the file if either points to a deleted show, so those references are omitted with a warning.
- [x] Settings of the show: presenter, window, kiosk, loop, which slides, pen color, narration, animation, timings
- [x] Settings of printing: what, how many slides to a page, in color or gray, hidden ones, frames
- [~] Settings of the view, of the browser, recent colors: kept as they are, not modeled. The list of slides unfolded in the outline is left out
- [~] Password against changes (`p:modifyVerifier`), `p:photoAlbum`, `p:kinsoku`: kept, not modeled

## Made from nothing (`create.ts`, `content.ts`, `markdown/`)

Five decks in `examples/slides`, made with the public functions alone, are checked by `test/examples-slides.test.ts` and against the schemas.

- [x] `createPresentation({ slides, theme, master… })`: slides by the name of a layout and what goes into its places, or freely placed; notes, transitions,
  animations; Office's design of 2023 or one's own colors, fonts, logo and layouts; a template that was read
- [x] Paragraphs, lists, links, tables, charts, pictures, films and sounds by the same functions as in Word and Sheets
- [x] What only OpenDocument can say is said in PowerPoint's terms before it is written: distances of lines by their fonts, pictures of StarView (`inItsTerms` in `index.ts`)
- [x] From Markdown: headings begin slides, rules too, comments are notes, tables and pictures get slides of their own

## Slides, layouts, masters, notes

- [x] Backgrounds: fills, those of the theme with a color, effects, black and white
- [x] Placeholders: kind, index, size, orientation, prompts of one's own
- [x] Hidden slides; shapes and animations of the master shown or not; which footers new slides get
- [x] Notes pages, which get a master if there is none
- [x] Date, time and slide number as fields
- [x] ActiveX controls, by pictures and by VML; diagrams of PowerPoint 2002 and 2003 (see `drawing.md`)
- [x] Names, creation ids and the like are kept, those of the group that holds all shapes too
- [-] Empty elements, defaults that are written out, runs without text, and what the last program thought of the spelling (`dirty`, `err`): left out

## Transitions (`transition.ts`)

- [x] All 21 of 2007, with their options; speed, on click, after some time, sounds that loop and stop
- [x] Those of 2010 (`p14`), 2013 (`p15:prstTrans`) and morph (`p159`), written with a fade for older versions; durations in milliseconds
- [x] Invalid options are omitted individually with warnings. PowerPoint rejected four of 73 generated transition files
  before this change, including a morph with an invalid option and a valid fade fallback. It opened all 73 afterwards.
- [~] Kinds that come after those: read by name, written as none

## Animations (`timing.ts`)

- [x] The whole tree of §19.5: parallel, sequence, exclusive; all behaviors (animate, color, effect, motion, rotation, scale, set, command), sound and film
- [x] Times: conditions to begin and end, repetition, pace, reversal, restart, what remains, time filters; steps by word and letter; what follows an effect
- [x] Narration, full-screen video and animating text backwards accept both `true` and `1` and survive saving and reopening.
- [x] Targets: shapes, their backgrounds, paragraphs, characters, parts of charts and diagrams, slides, sounds in the file and elsewhere, bookmarks in films (`p14:bmkTgt`, with a click on the film for older programs)
- [~] Ink as a target (`p:inkTgt`): read as the shape that it is, and written as one
- [x] Builds of text, diagrams, charts and objects
- [x] Presets with class, number and variant
- [x] Bounces at the end (`p14:bounceEnd`, and `p14:presetBounceEnd` on the effect they belong to), written as PowerPoint does, with all of it once more without them for older versions. What else 2010 added is kept

## Comments (`comments.ts`)

- [x] The older kind, with numbered authors, places and replies (`p15:threadingInfo`)
- [x] The present kind (`p188`): threads, resolved ones, what they are about: a shape, some of its text, the slide
- [x] Authors with accounts, both kinds of lists. Each comment is written as the kind it came as
- [x] Numbered comments precede their replies even when imported in reverse order. Authors, comments and parent references
  use the same replacement numbers or GUIDs. Dates without times get midnight. Modern comments and replies require a
  timestamp, so a missing or invalid date becomes 1970-01-01 with a warning. Older comments can omit it.
- [x] Replies to replies are attached to the original thread. A missing parent or a cycle starts a separate thread.
  The writer warns when changing these links and retains all messages.
- [~] Reactions, tasks and history of present comments: kept, not modeled

## What PowerPoint would ask to repair (`allowed.ts`, `../timing.ts`)

A presentation may hold what a file of PowerPoint may not. It is put right when it is written, not when it is read.

- [x] A master and an empty layout where there is none, and every slide with a layout
- [x] Slides from one to 56 inches wide and high
- [x] If slide IDs repeat, the first keeps incoming links and the others get new IDs, with a warning. Sections list
  every slide once in presentation order. Each layout belongs to one master and gets a number distinct from its master's.
- [x] Guide positions fit a signed 32-bit number in eighths of a point. Notes dimensions fit a signed 32-bit length
  in EMUs after rounding to eighths of a point. PowerPoint 2021 can otherwise open a file but save an unreadable copy
  with a notes page of size zero.
- [x] One title on a slide: further ones become text boxes that look the same. No file that PowerPoint saved has two
- [x] Animations of shapes that are not there, and such without a target, are left out
- [x] Ids of table styles are GUIDs; sizes of bullets from 25 to 400 %; objects without data or link are written as their pictures
- [~] Two contents for one place of the layout: PowerPoint saves that itself, and it is left as it is

## What is lost or changed

- [~] Of alternate content on the level of a slide the choice that we understand is kept, the fallback is made anew
- [~] An element that several things share is written for each. Tags with the same content may become one part
- [x] What is not understood, extensions first of all, is kept as XML in `extra`, with the parts that it refers to, and goes back to its place in the order of the schema

# Architecture

tenoffice reads, shows, edits and writes Word documents, workbooks, presentations and Visio's drawings, in the browser and in
Node. It is one package with a module for each application (`tenoffice/word`, `tenoffice/sheets`, `tenoffice/slides`,
`tenoffice/visio`) over a shared `core`. `ui` has an interface for each, which nothing else needs or knows of.

```
file ──read──▶ document ──layout──▶ scene ──paint──▶ canvas · SVG · PDF
                 ▲  │
              ops│  └──write──▶ file
                 │
               editor ◀──changes──▶ other people's editors
```

## Principles

1. **A document is plain, immutable data.** `WordDocument`, `Workbook` and `Presentation` are typed objects that can be
   written out as JSON, compared, and passed to a worker. No parents, no classes with behavior (the grid of a sheet is
   the one exception), no caches inside. Every format reads into this model and writes from it; there is no "docx model".
2. **Everything is a function of the document.** Reading, laying out, resolving styles, commands: `(document, …) =>
   result`. What is expensive is remembered in a `WeakMap` keyed by the object it was computed from. Since an edit
   replaces only the objects it touches, that is all there is to invalidation.
3. **There is one way to change a document**: operations (`core/document/op.ts`) on properties, lists, rich text and
   grids, addressed by path. Commands ("make bold", "insert row") are functions that return operations. History and
   collaboration work on operations and know nothing of applications.
4. **Layout makes scenes, backends draw them.** A scene (`core/paint/scene.ts`) is a list of text, paths, pictures and
   groups in points. Layout never touches a canvas; it measures through `Fonts`.
5. **Pay for what you use.** No module has effects on import. Formats, chart kinds, metafile players and whatever else is
   rare are reached by `import()` or by their own entry point. A viewer never loads editing. What is loaded at once imports
   from the file that has it, not from an `index.ts`: with that a bundler takes along whatever else of it is used anywhere.
   `tools/size.ts --why` says who brings in what.
6. **No dependencies at runtime.** Development uses TypeScript, Vitest, a canvas for Node and Playwright.
7. **Nothing is lost quietly.** What a file says and the model has no place for goes in an `extra` (XML as it was) or in
   `kept` parts, and is written back to the same format. What cannot be read is a `Warning`, not an exception.

## Layers

A module may import from its own layer and those above it in this list. `test/layers.test.ts` checks it.

| Layer | What |
| --- | --- |
| `core/*.ts` | units, colors, equality |
| `core/package` | bytes: zip, compression, XML, OPC packages, compound files, encryption |
| `core/text` | rich text: model, deltas, paragraph layout, Unicode |
| `core/fonts`, `core/paint` | measuring; scenes and the backends that draw them |
| `core/document` | operations, what documents share, properties |
| `core/drawing`, `core/chart`, `core/math`, `core/image` | shapes, themes, charts, equations, metafiles |
| `core/access` | what a page says, as a tree and as elements, for those who do not see it |
| `core/html`, `core/markdown` | reading HTML and Markdown, for the clipboard and for making documents of them |
| `core/odf`, `core/ole`, `core/iwa` | what the OpenDocument formats share; what the binary Office formats share; what Pages, Numbers and Keynote share |
| `core/edit` | the editor, history, collaboration |
| `word`, `sheets`, `slides`, `visio` | the applications. None imports another |
| `worker` | the three in a worker |
| `collab` | a room for a document on a server, and the links to it from browsers |
| `ui` | toolbars, menus, dialogs and panels around the three ("The interface" below) |
| `index.ts` | opens anything, by loading what it needs |

In each application:

| | |
| --- | --- |
| `model.ts` | the document's types, the contract everything else is written against |
| `<format>/index.ts` | exports one `Format`: `read` and `write` (`docx`, `doc`, `rtf`, `odt`…) |
| `resolve/` | the styles cascade: what a paragraph, cell or shape finally looks like |
| `layout/` | document to pages and scenes; hit testing, carets, selections |
| `edit/` | commands: `(document, selection, …) => Edit` |

## The model

- **Lengths are points**, plain numbers, everywhere: in models, layouts and scenes (`core/units.ts` converts; what a
  file says survives the round trip exactly). Angles are degrees clockwise. Fractions are 0–1, never percent.
- **Absent means inherited or default.** Do not store defaults a file does not state. `null` is not used, but where a
  comment says so.
- **Rich text** (`core/text/text.ts`) is one sequence of characters, objects and paragraph marks. Everything textual is
  one: the body, a cell, a header, a shape. Offsets count that sequence. Things that span text are a start and an end
  marker in it.
- **One vocabulary**: `CharacterProps` and `ParagraphProps` serve all applications, so the text engine, the clipboard and
  the commands do too. `Drawing` does the same for shapes, pictures and charts.
- **Ids** (`Drawing.id`, `Slide.id`, `Sheet.id`) are kept from the file where it has unique ones. New ones are random, for
  two people may add things at once.
- Properties that change independently are separate properties, for they merge separately.

## Pages, scenes and pictures

- **Every application's `layout/index.ts` exports `pages(document, environment): Iterable<Page>`** (`Pages` in
  `core/paint/pages.ts`): what printing the document gives, a page at a time. `tools/render.ts`, `tools/compare` and the
  PDF export ask for nothing else. Whatever else a layout offers (a sheet's grid on the screen, one slide, where the
  caret is) is its own affair.
- `pages` of slides also gives the pages with notes, below the slide or `beside` it, and handouts of 1, 2, 3, 4, 6 or 9 slides (`{ what: 'handouts', perPage: 6 }`);
  `presentation.print` is what its author would have.
- A `Page` is a size and a scene. The scene starts with what is behind everything, the page's color or a slide's
  background; paper that is simply white is left to whoever draws it.
- Pictures are named by their id in `document.media`. Whoever draws loads them first:
  `loadImages(document.media, imagesIn(page.scene), { fonts })`, then `paintScene(context, page.scene, { images, fonts })`,
  `toSvg(page, { images })` or `toPdf(pages, { images, fonts })`.
- What leaves the screen goes the same way: `write(document, 'pdf')`, `print` and `picture` of the package take `pagesToPrint`
  (`src/printed.ts`), and are loaded when somebody asks for them. `environment.access` adds to each page what it says, for tagged PDF, and
  `environment.live` what somebody can open or fill in there: comments (`Page.notes`) and fields (`GroupItem.field`). Each layout has a `live.ts`
  for that, which nothing loads that only shows pages.
- The canvas keeps what takes long to draw (shadows, tiles, drawings, large pictures) with the object of the scene that it
  shows. So a layout gives the same item again for what has not changed, and a new one for what has.
- Where things move (`paintScene(…, { moving: true })`), it keeps every group that stays the same from frame to frame as a
  picture, and draws that moved, turned, scaled or faded. The frame in which all has come to rest is painted without.
- Text says how wide layout found it to be, and every backend draws it that wide, so what is drawn never disagrees with
  where the caret is, whichever font a machine has.

## Reading and writing

- Readers take whatever real files contain: match names after `parseXml` has normalized prefixes, accept missing parts,
  wrong case, unknown values. A damaged part costs that part, with a warning.
- Writers write what the format's own application would accept without repair, in the order the schema asks for,
  the same bytes for the same document.
- Relationship ids mean nothing outside of the part they were in. In an `extra`, `r:` attributes therefore say what they
  lead to: `r:id="tags|/ppt/tags/tag1.xml"` (`core/package/references.ts` has the notation, and turns it both ways).
- `read(data, { first: 1 })` reads no more than the first slide of a presentation: for a picture of the file, or to show something
  while a worker reads the rest. Of 130 slides with 22 MB of XML that is a fifth of the time or less.
- The test of a format is the round trip: `read(write(read(file)))` equals `read(file)`.

## Files from strangers

An application opens what strangers send, in the browser of somebody who is signed in, and shares it with others. So
whatever a file says, reading it gives a document or a `DocumentError`, soon and without taking much memory; with what was
read everything else works; and nothing in it runs, or tells anybody that it was opened.

**How much a file may make of itself.** Some limits are for the application to set, before it opens files and in every
worker that does (`setLimits({ unpacked: 1e8 })` of `tenoffice`); what they are without that is in `LIMITS`:

| | | beyond it |
|---|---|---|
| `unpacked` | 2 GB that all compressed parts of a file come to | refused |
| `ratio` | 200 times the size of the file, once that is over 64 MB | refused |
| `elements` | 5 million elements in all parts of XML or HTML that are read as a whole (sheets are not), or paragraphs of an older format | refused |
| `depth` | 1000 elements within elements; in HTML 512, as in browsers | refused; HTML goes on beside |
| `cells` | 17 million cells in all sheets, also those that only have a format. One with a formula counts as four | refused |
| `repeated` | 1 million cells of an OpenDocument sheet that are there because the file says "so many times" | left out |
| `pixels` | 134 million pixels of a picture (11,585 × 11,585) | the picture is not shown |

`elements` and `cells` are counted over the whole file (`Allowance` in `core/limits.ts`). A file that has more is refused with the reason
`large`, and no part of it is left out with a warning as a damaged one would be: saved like that, a workbook would have lost its largest
sheet. For somebody who only looks at a file, `read(data, { onTooLarge })` gives what comes before the limit, and says that it did.
A server sets them by its memory: an element takes up to 1 KB until the document is saved, a cell some 200 bytes.

The others are constants (`MOST…`, `DEEPEST`, `LONGEST`) beside the code that they protect. They are far beyond what
documents have, and what is beyond them is left out, mostly with a warning: 100 groups in groups, 100 styles based on each
other, 60 tables in tables in RTF, 200 elements of an equation in one another, 20 fields in fields, 20,000 repeated cells in
the tables of an OpenDocument text, 1024 columns of such a table, 4 million cells filled by array formulas and spills, 8 million
points of charts without a value, 1 million cells in a table of HTML. Parts can also be there once and be used
thousands of times, a slide or a chart: what is read again may come to 8 MB and 8 times what is there (`Repeats` in
`core/package/room.ts`), and beyond that the file is refused, as are old binary files whose pictures lie in one another (`Room`) and
passwords that would take minutes to try. What is shown has its own: 32,767 letters of a cell, 2
million of a paragraph, shadows of 400 points, 33 million pixels of a drawing within a PDF. Entities that XML declares
itself are never expanded. Should an engine run out of stack all the same, or a text become longer than it can have, `read` says that
the file is damaged, with the engine's error as the `cause`.

Two things may still take their time, because an honest document can ask for them as well: calculating, which works in
steps for the application to stop (`calculate(ms)`), and layout, which gives page after page.

**Names.** A style, a font or a sheet can be called `constructor` or `__proto__`. Objects that are filled with names from
files are read with `entryOf` and written with `setEntry` (`core/entries.ts`), or are a `Map`; `test/entries.test.ts` finds
every place that does otherwise. **Patterns.** A regular expression may need no more than time in proportion to the text:
`test/patterns.test.ts` tries all there are with texts made to be slow for them. **Lists.** Engines take only so many arguments,
Safari 65,536: whatever a file can have any number of is not handed over with `push(...more)` or `Math.max(...list)` but with
`append` and `maxOf` (`core/lists.ts`); `tools/fuzz.ts --lists` finds where it is.

**What we write for a page.** HTML and SVG hold no scripts, no handlers of events and no `javascript:`, whatever the texts
and names of the document are; they are made as trees, and only the writer of the tree puts in quotation marks. Links go
through `safeLink`, which leaves out all that would run or open something (`javascript:`, `data:`, `file:`). SVG pictures of a
document are only ever shown as pictures, where browsers neither run nor fetch anything for them.

**Nothing is fetched.** The model keeps the address of a picture that is not in the file, and nothing is shown in its place.
In HTML the address is in `data-src`; with the option `linked` it is in `src`, and whoever shows the page fetches it, by which the
one who sent the document learns who reads it and when. WEBSERVICE, RTD, DDE, IMAGE and the like give an error or
the result that the file has. Macros, OLE objects and ActiveX controls are kept as bytes and shown as their picture.

What is left for the application:

- The documents themselves keep their links as they are. Before opening one on a click: `safeLink(url)` of `tenoffice`.
- To take macros out rather than keep them, save as docx, xlsx or pptx; objects and controls stay.
- CSV files whose cells came from others and that somebody will open in Excel: `write(workbook, 'csv', { guarded: true })`
  puts an apostrophe in front of text that begins with `=`, `+`, `-` or `@`. It is not the default, because every other
  program finds the apostrophe in the text.
- The ids and class names in HTML that we write come from the document: show such a page in a frame of its own, or a
  bookmark could have the name of something in yours.
- Changes that come from other people are checked before they are applied (`core/edit/check.ts`), also whether what they set
  is something that can stand there (`edit/fits.ts` of each application). So is what a page has put on the clipboard as if it had
  been copied here.

`./dev small node tools/fuzz.ts docx` damages documents of the corpus and sends them through everything, `… bombs` tries small
files that ask for much, and `node test/harmless.browser.ts` shows in Chromium what we write of documents that have
`"><script>` and its like for every text and name, and reports whatever runs or is fetched.

## Editing

**A command is a function `(document, selection, …options) => Edit`**, and an `Edit` (`core/document/op.ts`) is
`{ ops, selection }`: what to do, and what is selected afterwards. It changes nothing itself.

```ts
const { ops, selection } = toggleText(editor.document, editor.selection, 'bold');
editor.apply(ops, { selection });
```

- **No operations** means that there is nothing to do, or that only the selection moves. A command that does not apply
  where the selection is gives back the selection it got, so a button is enabled if its command has operations. It is the same if
  the document may not come to be so: its last sheet deleted, a layout removed that slides stand on.
- **An error** (`RangeError`, `FormulaError` for a formula) is what a command throws that is told to do something with what is not
  there, or what cannot be: a style, comment, section, sheet or layout that the document does not have (`thereIs`), a name that is taken, a
  formula that cannot be read. A dialog asks first: `nameProblem`, `sheetNameProblem`, `isBookmarkName`, `readFormula`.
- **Undefined** instead of an edit says that somebody else may have a try: the text of a shape that has none (`openText`), a key
  that is not for this (`doInput`, `pressDrawings`, `inputRule`).
- **What a command changes** is what is selected, or has a place or id of its own as the argument after the selection
  (`removeComment(document, selection, id)`). Then the selection that it gives is the one it got, at the same things. Only what puts something
  at a place, and what opens something, takes the place instead of the selection: `insertSlides(document, index, …)`, `openHeader(document, place)`.
- **The same thing has the same name** in all three applications, and the same arguments in the same order: `formatText`, `toggleText(…, 'bold')`,
  `isOn`, `resizeText(…, 1)`, `formatParagraphs`, `find`, `findNext(document, selection, query, direction)`, `replace`, `replaceAll`, `setLink`,
  `linkAt`, `addComment`, `replyToComment`, `resolveComment`, `removeComment`, `setProperties`. One deletes what a document is made of (rows, slides,
  sheets, drawings) and removes what is attached to it (comments, names, sections, layouts). `null` takes away, in a change as in `setLink`.
  `to` of what moves is the one before which it shall be, by its place now.
- **Several commands at once**: `chain(document, selection, …steps)` runs each on what the ones before leave.
- **Say what was meant, and no more**, for that is what merges with what others do at the same time. Making a paragraph
  centered retains all of the paragraph, not only its mark, so that it holds for both halves if someone splits it. One
  property of an object is one `set` on that property (`setProps` in `core/document/patch.ts`), never the whole object.
  Text is never written again to change how it looks, and a row or a stretch of text that goes elsewhere is moved
  (`{ path, move, count, to }`). `inLetters` writes such a move of text as letters, for who only knows these, as `settled` does.
- **Questions** take a document and a selection as well, and give plain data: `formattingOf`, `rangesOf`, `linkAt`…
- **Selections** are plain data of the application's own choosing. Places in them are objects with a `path` and perhaps an
  `offset`, which the editor keeps pointing at the same things.

**Text** is edited alike everywhere, by `core/text/edit`. Its selection is `{ anchor, focus, pending? }`: two places, and the
formatting chosen at a caret for what is typed next. The paths can lead to any rich text, the body, a cell, a shape. For an editor
of one text alone, such as that of a spreadsheet's cell, the document is the text and the path is empty.

- Commands on one stretch of text (typing, deleting, Enter, inserting) take a document and a selection and need no more.
- Commands on formatting take a `TextContext` as well: what a selection covers, which may be cells or shapes, and what is in
  force once styles are applied. Each application has one, and exports the commands bound to it.
- An application wraps a command where it knows more: Backspace at the start of a list item is Word's own, then the common one.
- What several people did may have left text without a mark before a table (`open`). It ends where the table begins, so `locate` gives
  the table for that offset and `blockAt` the text, which is where a caret is. What is to follow such text needs a mark first
  (`isUnmarkedEnd`, `endedItems`), and so does what follows a marker that is taken away (`withoutMarker`).
- Objects whose type ends in `Start` or `End` are markers: they take up no room and come in pairs, by `id` if they have one, else
  nested. Deleting never leaves half of a pair.

**What is typed** comes through `core/text/edit/input`, an entry point of its own. A `TextField` is a hidden editable element with the
letters around the caret in it (`fieldOf`). The browser and its input methods change that as they like, and what came of it is told to the
application as a `Typing`, which `typeOver(document, selection, typing, typeText)` does to the document. So corrections, Japanese and the
keyboards of phones need no code of their own. What is more than letters, such as Enter, Ctrl+B or a paste, is kept from the field and
comes as data (`Input`); in Word `doInput` does it. `test/input/page.ts` is a whole example, with the clipboard, and `test/input/slides.ts`
one of a presentation with the list of its slides.

What typing turns into by itself (dashes, quotes, links, a capital, a word in place of another) are rules in `core/text/edit/rules.ts`, tried
after each letter by `inputRule`. How a rule writes, formats and links is up to the application (`RuleHands`), and so are the rules that make
lists: `word/edit/input-rules.ts`, `slides/edit/input-rules.ts`.

**Word's commands** are in several entry points, for they come to more than anybody loads who only wants to write: `word/edit` has what
is needed for that, and what is behind a menu is in `word/edit/tables`, `objects`, `fields`, `pages`, `document` and `compare`. Which command is
where is listed by Word's ribbon in `docs/checklist/word-editing.md`.

**Drawings** are edited alike on slides, on sheets and in texts, by `core/drawing/edit`, with `{ drawings: [{ path }] }` as the
selection. What only the application knows it says in the options: `onSlides(presentation, presets)` for slides, for there the
layout has a say in where a placeholder is and what it looks like; `editDrawings` for sheets, where drawings are at cells.
Shapes are merged by an entry point of its own, `core/drawing/edit/merge`, a text as its letters if it is given `lettersOf` of
`slides/layout`. Where that would come to more pieces than anybody
could use, the edit has no operations and says `tooMuch`.

The looks that a person picks from Office's galleries are data with names in `core/drawing/edit/gallery`, to be loaded when a gallery is opened: styles for shapes, lines,
pictures and WordArt, table styles, color schemes, fonts, backgrounds, borders of pages. Each kind has its command (`setShapeStyle`, `setPictureStyle`, `setLetterStyle`…);
to show one, apply it to a sample and paint that, as `tools/drawing/galleries.ts` does.

**On slides** two things come after every command. Both are functions of `slides/edit`:

- `settled(presentation, edit, fitting)` adds to an edit what has to follow from it: connectors let go of shapes that are gone,
  animations and comments forget them and go on with the paragraphs they were for, and, if it is given `fitting(environment)` of
  `slides/layout`, text shrinks or its shape grows as the shape says. An editor applies `settled(document, command(…), fitting(…))`, never the
  bare edit of a command.
- `repair(presentation)`, as for every document: before a file is edited, and after changes of others have been merged.

**Visio's drawings** are sheets of cells, and `visio/model.ts` keeps them so: inches, radians, y going up, and a formula beside most
values. Everything that comes out of `visio/layout` and goes into a command of `visio/edit` is in points from the top left all the same.

- A page with `board` has no edges and is measured from a point somewhere in it. Such are the drawings of Excalidraw, which `visio/excalidraw` reads and
  writes. What a file said is kept in `own` of the shapes and the document, as text that only the format reads: it writes what a shape says now, and the rest as it was.
- A value that stands in a file counts, as it does for Visio, for not all programs write the formulas right. Only what a change
  touches is worked out again, by `settled(drawing, edit, measuring(environment))`, which every edit has to go through: it says the new
  values of all cells that go by what has changed, in other shapes too, and leads lines to where their shapes are now.
- What a shape says is little, and what it has from its master, its styles and the theme is much. `viewAt(drawing, path)` answers
  for all of it: `view.number('Width')`, `view.string(…)`, `view.rows('Property')`. Views are remembered with the page, and after a change
  only those that read something else are new, so that dragging one shape among a thousand takes milliseconds.
- Text is that of `core/text`, and its commands work with `TEXT` of `visio/edit`. `openText` begins it, also where a shape has only its master's.
- Lines are glued by formulas and by a list beside the shapes (`Connect`), for there are programs that read only one of them. Commands keep both.
- Files before 2013 become the same model: `visio/vdx` reads and writes the XML of 2003 to 2010, `visio/vsd` reads binary versions 5 to 11 and supports parts of earlier versions. A shape in them
  says again what it has from its master, and `withoutInherited` takes that out, so that it follows its master as one of today does.
- `visio/stencils` are libraries of our own, each a small table of outlines and words that is made into masters when it is opened. `visio/mermaid` makes shapes of a flowchart
  that is written as text, and lays them out with `tidyShapes`.

**Auto Size** adds and removes whole printer sheets when you edit a drawing. `growsByItself(drawing, index)` reads the page
setting. When applying commands directly, call `autoSizePage(drawing, selection, index)` on the resulting drawing, then pass its edit
through `settled`. Its `by` vector gives the shift in paper points to the right and down. `growPage` only adds sheets.
The two commands use the saved printer paper, orientation and margins where they match the drawing. For custom paper, pass the
horizontal and vertical distances between sheets in points as the fourth argument. Guides can lie outside the drawing without enlarging it.

**Rulers and guides.** Use `rulersOf(drawing, 0)` to read the first page’s ruler origin, number of paper points per drawing unit
and saved visibility. The view menu temporarily shows or hides the rulers and guides. Use `setRulers(drawing, selection, 0, { shown: true, guides: true })`
to save those preferences in the drawing window. Guides themselves are shapes that stay in the file. They can be outside the paper.

```ts
import { addGuide, editDrawingAlone, guidesIn, moveGuide, settled } from '@tensorworks-net/tenoffice/visio/edit';

const editor = editDrawingAlone(drawing);
const page = ['pages', 0] as const;
const added = addGuide(editor.document, page, 'vertical', [144, 72]);
editor.apply(settled(editor.document, added).ops);
const guide = guidesIn(editor.document, page).find(({ id }) => id === added.ids[0]);
if (guide?.movable) editor.apply(settled(editor.document, moveGuide(editor.document, guide.path, [216, 72])).ops);
```

Use `'horizontal'` or `'point'` for a horizontal guide or a guide point. Moving a horizontal or vertical guide only changes the
coordinate perpendicular to it. To remove a guide, use `deleteShapes(drawing, selectShapes(guide.path))` with the current document.
As with other shape edits, refresh paths from `guidesIn` after insertions, deletions or reordering.

**Linked shape data.** `recordsetsIn(drawing)` lists the rows saved inside a VDX or VSDX, including the page and shape IDs
in each row's `links`. Read and update fields by `column.id` (Visio's `ColumnNameID`). The column label can change independently.
Values are returned as stored text. A missing key means null. `updateRecordset` takes a batch of changes by row ID and leaves
every omitted field alone. Use `null` to clear a field, a number or boolean for a typed value, and an ISO date such as `2026-05-23`.

```ts
import { read, write } from '@tensorworks-net/tenoffice/visio';
import { editDrawingAlone, recordsetsIn, settled, updateRecordset } from '@tensorworks-net/tenoffice/visio/edit';

const editor = editDrawingAlone(await read(bytes));
const drawing = editor.document;
const orders = recordsetsIn(drawing).find(set => set.name === 'Orders');
if (orders) {
  const edit = updateRecordset(drawing, undefined, orders.id, [
    { id: '8', values: { 'Unit cost': 12.50, Approved: true } },
    { id: '9', values: { Comment: null } },
  ]);
  editor.apply(settled(drawing, edit).ops);
}
const saved = await write(editor.document, 'vsdx');
```

This changes the embedded rows and linked shapes together in one undo step. `settled` updates dependent formulas and labels.
Guarded properties stay as they are. `SETATREF` can send a change to another cell. Visio's `RefreshOverwriteAll` controls
whether to update detached properties. These operations leave connection strings and queries alone and never contact a data source.

**Visio validation.** `validationIn(drawing)` reads the saved Check Diagram results. It returns `undefined` if no validation
data is present. An issue's `ruleSet` and `rule` identify its rule. Rule numbers are local to their set. An issue without
`page` applies to the document, and one with `page` alone applies to the page. `ignored` records the issue's own flag.
`visible` also accounts for ignored rules and the Show Ignored setting.

```ts
import { updateValidation, validationIn } from '@tensorworks-net/tenoffice/visio/edit';

const results = validationIn(editor.document);
const first = results?.issues.find(issue => issue.visible);
if (first) {
  const edit = updateValidation(editor.document, undefined, [
    { issue: first.id, ignored: true },
    { showIgnored: false },
  ]);
  editor.apply(edit.ops);
}
```

A batch also accepts `{ ruleSet: '3', rule: '2', ignored: true }` and `{ ruleSet: '4', enabled: false }`. Ignoring a rule
keeps its saved issues and their individual flags. Enabling a set controls the next check. These edits do not run rule
expressions or change the saved validation time.

`copyValidationRuleSet(drawing, selection, sourceDrawing, setId, newName?)` returns an edit and the new set's `id`.
It copies rule definitions without bringing in source issues or ignored flags. A matching universal name replaces the
destination set and clears only the results of its old rules. Supply a new name to keep both.

`addValidationRuleSet(drawing, selection, { universalName, rules })` creates a set with an optional list of rules.
Each rule has a `name`, an optional `target` (`'shape'`, `'page'` or `'document'`), and optional `filter` and `test` expressions.
For example, `{ name: 'Label', filter: 'ROLE()=0', test: 'LEN(SHAPETEXT(TheText))>0' }` flags ordinary shapes
without text. `addValidationRule(drawing, selection, ruleSet, rule)` appends a rule. Both edits return the new `id`.

`addValidationIssue(drawing, selection, { ruleSet, rule, page, shape })` records a manual issue and returns its `id`.
These arguments use IDs. Omit `shape` for a page issue and omit both `page` and `shape` for a document issue.
A rule without a test keeps manual issues across rechecks. `deleteValidationIssue(drawing, selection, id)` removes
one issue. `deleteValidationRule(drawing, selection, ruleSet, rule)` and `deleteValidationRuleSet(drawing, selection, ruleSet)`
remove their associated issues too.

`checkDiagram(drawing)` evaluates enabled rules locally. It returns the number of rule and target pairs checked,
the current `issues` and a `skipped` list with rule IDs and reasons. Check `skipped` before declaring a drawing clean.
The checker follows connector direction, layers, containers and lists, and includes the selectable members of groups.
It does not execute macros, call add-ons or follow external data connections.

`recheckValidation(drawing, selection, checkedAt)` performs that check and returns the report and an undoable edit.
Pass an ISO date and time such as `2026-09-20T10:13:38`. Existing issues that still apply keep their IDs and ignored
flags. Disabled rules, rules without tests and skipped rules retain their saved results. The validation time advances
only on a complete check. A preview missing foreground pages leaves the stored results untouched.

**Animations** are a list to whoever edits them (`animationsOf`), though files have a tree. What there is to choose from is data in an
entry point of its own, `slides/edit/effects`: `EFFECTS.entrance.fly` goes into `addAnimation(…, { effect, direction, pieces, letters })`,
and `effectOf(animation.node)` finds the name for one that is there. `pieces` takes a text apart by its paragraphs, a chart by its
series or categories, SmartArt by its points; `PIECES` says what goes with what, and `settled` keeps them in step when a series or a
point comes or goes. `slides/animate` plays the tree alone and knows nothing of the names.

**A slide show** is `slides/show`. Its state is plain data that a presenter's window can be sent: which slide, when that began, and
the clicks since. `next`, `back`, `goTo`, `click` and `tick` give another state for a moment of the application's clock,
`paintShow(presentation, state, now, environment)` what is to be seen then, `paintNext` what comes with the next click, `pointAt`
what a click would follow, `restsFor` for how long nothing moves. Nothing happens by itself: an application paints while things
move, and gives what `playing` says to `Players`, which has an element for each film and sound. `test/app/show.ts` is all of it in 150 lines.

**Charts** are edited by `core/chart/edit`, the same in all three applications. The selection is `{ path, element? }`: which
chart, and which part of it, as `hitTest` of `core/chart/paint` finds it. A chart has its numbers either in a small workbook
inside the file, on slides and in texts, or from cells of the workbook that it is in: `isFromCells(chart)` tells. The former is
edited as a table (`tableOf`, `setCells`, `insertCategories`…), and what Office shows for "Edit data" is brought in step when the
file is written; the latter by its references (`setSource`, `addSeries`, `setSeriesData` with formulas), and the values follow
from the cells. If something is typed into it beyond its cells it lets go of them, and has a table from then on. Its parts are
chosen, dragged and sized with the pointer by `PartEditing` of `core/chart/edit/pointer`, a mode of the pointer for drawings.

**SmartArt** is its outline: `diagram.content.points`, each with a text and a level. Texts in it are edited with the commands for
texts at `[...diagram, 'content', 'points', 3, 'text']`, the rest by `core/drawing/edit/diagram`, an entry point of its own.
`diagram.shapes` is only how it was drawn last: `drawnShapes(diagram)` gives them if they are still right, and otherwise layout and
writers draw it anew. For that they need the layout engine: ask `needsPainters(document, painters)` after an edit, which costs next to
nothing, and if so call `loadPainters(document)` again, as for the first chart. A program that goes through all texts or shapes of a
document changes `diagram.shapes` too. That is not lost: before a file is written or a diagram laid out anew, `diagram/settle.ts`
takes it over into the diagram, texts to its points, looks and places to its boxes; what SmartArt has no words for, such as that a
shape is gone, makes a group of ordinary shapes of it. A click finds a shape that shows the diagram, `[...diagram, 'shapes', 2, 'text']`; `toPoint` and `toShape` of
`slides/layout/diagram` lead from there to the text of a point and back, and `inDiagrams(environment)` tells commands on
formatting what the letters look like.

**Tracked changes** (Word) are not the commands' concern. `tracked(document, selection, edit, revision)` turns what any
command came to into the same with deletions marked and insertions signed. A command that only says the same in another form,
such as text into a table, has `untracked` in its edit, and is done as it is. `compareDocuments(first, second, revision)` of
`word/edit/compare` gives a document with the changes that lead from one to the other: rejecting all of them gives the first, accepting
them the second.

**What people's combined edits leave behind** can be odd: a row that lacks a cell, a field without its end. Layouts and writers
take it as it is, and `repair(document)` gives operations that put it right. They depend on the document alone, so everyone would do the
same, and nearly all of them delete or set something, which does no harm if two people do it at once. What is read
from a file is repaired before it is edited, and `applyAll(document, repair(document))` is what every editor of it begins with (`editDocument` for Word, `editPresentation` for slides).
Both also refuse what nobody could lay out, see "Which changes are refused" in collaboration.md.

## Collaboration

`Editor` (`core/edit`) holds a document and applies operations. Underneath is a CRDT of our own that follows the
operation language: properties are last-writer-wins registers, lists, text and rows and columns are sequences of
identified elements, formatting is a register for each property of each character. What a document was opened with needs
no metadata: its elements are identified by where they were. Undo switches a person's own change off and leaves
everyone else's in place. `editor.changes(since)` and `editor.merge(changes)` are all a transport needs.

Somebody who edits alone needs none of that. `editAlone` holds the document and what takes each step back, and has the same
`Editing` in front, which is what commands, input and views are written for. A page that also shares documents loads the other
with `import()` when it does. `Alone` in the names of `word/edit`, `sheets/edit` and `slides/edit` says which it is.

## In a web application

Everything a user interface asks for is a function here: what is at this point, where is the caret, which rectangles
does the selection cover, what formatting is in force, which operations does this key make. Results are plain data, so
Svelte can hold them in `$state.raw`, and `Editor.subscribe` follows the store contract.

- **Showing.** `showPage` of `core/paint` draws a page on a canvas, pictures and all, and draws it again once they are there.
  Called for the same canvas after each change, it draws only what the change has touched if all of it would take long. That goes by the objects
  in the scene, which layout keeps for what has not changed.
  `stackPages` says where the pages of a document are below each other, and which are in sight: only they are laid out at once and
  drawn, and `layout.finishLater` does the rest in the pauses. After a change `layout.expected` has the pages from before it until
  the new ones are there, so that the scroll bar does not jump with every letter. `ScrolledPages` of `word/input` does all of this for a window that
  scrolls, and shows the end of a long document at once: with pages of its own until those before it are laid out. A sheet has no pages: `paintWindow` of `sheets/layout` draws what a window shows of it, and
  `extentOf` and `scrollAt` let the browser scroll it. There is room for at least 1,000 rows, and more of it comes by the thousand, never while the scroll bar is held: it would run away from the hand.
- **Working in it.** `EditorInput` of `core/text/edit/input` has the browser in it, and the `Commands` it is given have none.
  `word/input`, `sheets/input`, `slides/input` and `visio/input` are such commands, and `slides/input/overview` those for the list of the slides beside one,
  with the same editor. In a presentation text, drawings or slides are selected, and the wrappers `onText`, `onDrawn` and `onCells` make
  a button work on whichever it is, `input.onChart` on the part of a chart that was clicked (`input.chart`).
- **Drawings** are selected instead of text or cells, never beside them: a selection has `drawings` or it has not (`isDrawn`). `core/drawing/edit/pointer`
  knows what a click or a drag on them comes to, wherever they are; the inputs tell it what is where and put its edits into the terms of their
  documents: an anchor in a text, cells on a sheet. While one is dragged the document stays as it is, and `input.shown` is what to paint: so undo has
  one step, and others see one change. Fingers and pens come the same way: `core/text/edit/input/touch.ts` tells a tap, a drag and two fingers apart, the
  commands say with `grabs` what a finger takes along, and all else scrolls. `input.marks` is what they are taken by, as a scene to paint on top. `input.drawings()` is the pointer itself:
  `draw(tool)` makes the next drag draw something, or with `pointByPoint` the next clicks; `edit(mode)` shows the points of a shape or the crop of a picture. The rarer tools and modes are in
  `core/drawing/edit/pointer/modes`, to be loaded when they are wanted: pens and an eraser are among them.
- **Equations** are written where they stand: a selection says with `equation` where in one the caret is, and `Equations` of `core/math/edit/insert.ts` does what is typed there for all
  three inputs. `input.run(input.newEquation)` begins one, and `input.run(input.onEquation(insertStructure(…)))` is for a button on the one that is written in.
- **In order.** Pasting and the first equation take a moment, for something is read or loaded. `Commands.ready` says what somebody who writes at a place has to wait for, and until then
  keys, copying and cutting wait in the order in which they came (`core/text/edit/input/order.ts`). The pointer does not: it is aimed at what can be seen.
- **For those who do not see it** the canvas says nothing. `…/layout/access` makes of a page a tree of plain data (headings, lists, tables,
  descriptions, equations in words, and where each is on the page and in the document), and the `AccessLayer` of `core/access` keeps
  unseen elements of it above the canvas, touching only what has changed: for screen readers that wander about, fingers, the browser's
  search and its translation. The focus never goes there. It stays in the field that takes the keys, which has the text around the caret in
  the lines of the page and so tells what is typed and where the caret goes; for a cell or a drawing that is selected `follow` lets the
  field speak for its element, and the `Announcer` says what neither can, such as "table with 3 rows". Tagged PDFs are made from the
  same tree. What needs no pointer, and what keys to give it, is in `docs/checklist/access.md`.
- **In a worker** everything runs, laying out and painting included. `worker` opens and saves there. Documents are laid out on the
  page, because every click asks the layout something.

`examples/svelte` has components that do all this, each of about a hundred lines, and a page around them for any file. `test/svelte.browser.ts`
tries them as an application of Vite and in one of SvelteKit that have installed the package, in three browsers and on a phone's screen (`test/svelte`).
What a component would need more lines for is missing here.

## The interface

`ui/word`, `ui/sheets`, `ui/slides` and `ui/visio`, and what they share: `ui/kit` (elements, toolbars, menus, dialogs, zoom), `ui/text` and `ui/drawing` (what letters and
drawings have in the first three). It uses only what the entry points give to everybody, so whoever wants another interface loses nothing.

- **Plain elements.** `h` makes them; there is no framework and nothing that compares trees. The toolbars ask every control how it looks
  once after a change, two frames later, so no letter waits for them. Styles go into the page as one sheet (`adoptedStyleSheets`), with names that begin
  with `to-` and colors from `--tenoffice-…`, which the page around it can set.
- **A control is data** (`kit/control.ts`): a name, a label, an icon, keys, `look` (is it on, can it be used, what does it say) and what it does. There are
  buttons, menus, panels, lists that can be typed in, and colors. The same control works in a toolbar, in a menu, by its keys and in "Search commands".
  In a menu, what is turned on and off has a box to tick, empty while it is off. What is `one` of several, which another takes the place of, has only a color; and what
  `opens` a window has neither. Rows with a color that touch are one shape, without corners between them.
- **Toolbars are data as well** (`kit/toolbars.ts`): names of controls in groups, in rows or in the corner at the bottom, some of them only `when` there is a
  table or a drawing. `customize.ts` changes them, `onToolbars` gives them out to be kept, `mended` brings what was kept up to date with the
  controls that there are now. What is in no toolbar is in the menu at the end.
- **How large it is seen** (`kit/zoom.ts`) is one button that says it, with a menu under it: actual size, fit width, fit page, a step larger or smaller. It is above the document, and in the corner at the bottom
  when one only reads (`when: 'reading'`), for then there are no toolbars. What is fitted stays so as the window changes. A view says what would fit (`fits`), always with room for a bar to scroll with where one could be needed, or else it would come and go without end.
  A sheet has no pages: what fits there is all that is on it, never larger than on paper, and only until somebody edits. An application with a button of its own says `hasZoom: false`, is told by `onZoom` and calls `ui.zoom.set` and `ui.zoom.step`.
- **Seen once, and complete.** `openWord`, `openSheets`, `openSlides` and `openVisio` fetch the document's painters, the commands with their toolbars and the fonts at the same time, and `Shell.appear` shows it all when it is there,
  after half a second at most. Nothing that is seen moves for what comes later: the toolbars have their place kept (`test/ui/opening.ts` watches that). Dialogs, panels and galleries come by `import()` when somebody opens them.
- **Reading and writing are one view.** `ui.isReadOnly` can be set at any time (`readOnly` says how it begins): the toolbars and whatever else is `to-writes` go or come by one attribute, `through` lets no change pass, nothing is undone, and no
  keyboard comes up on a phone. Nothing is opened, laid out or loaded again, so it takes no longer than a frame (`test/ui/turning.ts` says how long).
- **A document in place of another.** While letters are looked at before they are made (`ui/word/merge.ts`), `WordUi` shows the letter and not the document: nobody can write in it, `ui.isReadOnly` says so, and
  the document is untouched. What selects a place in the document goes back to it.
- **Other files** that a command asks for, such as the other one of a comparison or a list of people, are opened by `file/open.ts` with what reads any format; what a command makes of them goes the way of a download (`giveDocument`), so
  an application with an `onFile` of its own gets those too.
- **What somebody is at** is an object (`WordUi`, `SheetsUi`, `SlidesUi`, `ChartUi`) with the document, the selection, what is formatted how, and few functions: `text(command)`, `draw(command)`,
  `select`. `TextUi` and `DrawingUi` are the parts of it that the shared controls need.
- **Drawings and sketches are one interface.** `openVisio` shows a drawing on pages, with libraries of shapes, themes and panels, or a board without edges (`isBoard`) as Excalidraw has
  them, and there most of that is `gone`: letters choose a tool, a hollow shape is taken by its inside, and lines are drawn as if by hand. What is new on a page goes to it by
  `ui.using`, a tool until it is put down. Pages grow when something is put beside them (`withRoom`), and what is seen of them stays where it was.
- **Several people** see where the others are with `ui.seeOthers(who, send)`, in all four: what they have selected, where they write, what they drag before it is let go of, and where they
  point (`kit/others.ts` draws it). `send` is given plain data for the others, whose `receive` takes it, and what makes no sense there shows nothing. `forget(client)` takes away whoever has left, `forget()` all of them. `ui.place` is what somebody sees (a page and
  how far down it, a sheet and its first cell, a slide, a part of a drawing), `ui.onPlace` hears that it changed, and `ui.goToPlace(place)` has somebody else see the same, whatever the size of their window.
- **A show for others** on machines of their own: with `ui.audience` set, `ui.present()` has the slide, the next one, the notes and the time in the page, for whoever speaks, and says at each step what
  there is to see (`slides/show/told.ts`), as plain data. `ui.watch(told)` shows exactly that and nothing else at the other end, on that machine's clock.
- `./dev light node test/ui.browser.ts` works with them in a browser; `tools/ui/look.ts` takes pictures of what a script does there; `tools/ui/icons.ts` makes the icons.

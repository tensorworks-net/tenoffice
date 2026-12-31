# Visio's drawings (`visio`)

Drawings of Visio since 2013: read, shown, edited and written. The specification is [MS-VSDX]; what it does not say was
found by comparing with the previews that Visio itself puts into its files. In the model a shape is what it is in Visio, a
sheet of cells with values and formulas, for these are what makes a connector follow its shapes (`visio/model.ts`).
Beside the tests of each part, `visio/edit/edit.fuzz.test.ts` tries all commands at random, alone and by two people at once, and
`visio/edit/fits.fuzz.test.ts` what strangers may send. `test/ui.browser.ts visio` works with the
interface in three browsers, as somebody would with the mouse, the keys and fingers.
Run `./dev node tools/bench/visio.ts 3000` to time repainting, moving the pointer, finding glue targets, selecting
shapes and checking parallel connectors for jumps on large drawings.

Run `./dev node test/visio.corpus.ts --fetch` to cache and check 58 public attachments from LibreOffice's issue tracker.
The hashes and attachment numbers are in `test/interop/visio.tsv`. Subsequent runs work offline without `--fetch`.
Use `--only tdf165700` to check one report or `--root directory` for a different cache. Each file is drawn and
saved as both VSDX and VDX. Reopening checks the shapes, connections, pictures, text, placement and drawing commands,
including clipping, colors, pattern tiles, effects and links. It checks the expected VDX shading and shadow adjustments separately.
The old radial presets use an ellipse ending at the sides of the outline. Converting a modern circular gradient to VDX
warns about this change. The tests check the center, both axes and endpoint colors against the original geometry.
Returning shadings use the [channel interpolation in Visio's page and PDF exports](https://github.com/christophervr/ooxml/blob/044ee20f93f7acd0179d76d3690aaa71ee8b1058/src/core/visio/__fixtures__/half-transparent-native.md).
The tests also check all 45 arrowhead numbers, labels inside grouped masters, dates and units in fields,
and the theme colors and gradient stops in [tdf#92270](https://bugs.documentfoundation.org/show_bug.cgi?id=92270)
and [tdf#168475](https://bugs.documentfoundation.org/show_bug.cgi?id=168475).
The Lucidchart drawing in [tdf#98791](https://bugs.documentfoundation.org/show_bug.cgi?id=98791) identifies
connections by part number alone. Moving a box must move its connector at the same point after either save.

Add `--patterns` for the five public pattern examples from [Vislog](https://visualsignals.co.uk/blogs/vislog/2008/03/creating-random-custom-line-patterns-part-2/)
and [John Marshall](https://johnvisiomvp.ca/wp-content/uploads/2020/05/christmaslights.zip), including a copy of each page
into a new document and the 149 references to pattern masters after each save.

Run `./dev node test/visio.native.ts --fetch` to check the [Visio 16 measurements](https://github.com/ChristopherVR/ooxml/tree/044ee20f93f7acd0179d76d3690aaa71ee8b1058/src/core/visio/__fixtures__).
The test checks 5,676 properties of 172 shapes on opening and after saving and recalculating. It checks shared font IDs,
saturated colors and themed gradient settings separately, and allows a one-level rounding difference on 32 of 1,288
color transformations. For connector jumps it checks 125 policy combinations, 68 radius measurements and 160 straight
and curved crossings. The [45-degree ties](https://github.com/ChristopherVR/ooxml/blob/044ee20f93f7acd0179d76d3690aaa71ee8b1058/src/core/visio/__fixtures__/native-line-jumps.md)
vary with endpoint rounding and are reported separately. Four edits to a connector with a saved arc are checked again
after saving as VDX and VSDX. With the lab fonts, the same run checks seven character scales and 58 label heights,
44 line positions and the sizes and baselines of 318 letters on opening and after both saves.
The inputs are pinned in `test/interop/visio-native.tsv`.
Omit `--fetch` for an offline run.

## Files (`visio/vsdx`)

- [x] vsdx vstx vssx, and with macros vsdm vstm vssm, read and written, with a password too
- [x] Pages, those that lie behind others, masters, style sheets, themes, colors, pictures, properties of the document
- [x] Recover a theme without a document relationship at its standard path when no linked theme exists, and restore the link on save
- [x] Cells with value, unit, formula and error; rows and sections, also those that only say that the master's is gone
- [x] Visio language tags and Windows numbers, including neutral languages, scripts, and numeric LangID values from third-party VSDX writers
- [x] Named rows written with only `LocalName` by third-party exporters can be used in formulas and saved as VSDX or VDX
- [x] What the model has no place for is kept and written again: windows, data connections, macros, embedded files, icons of masters
- [x] What was not changed is written as it was read, and the same drawing gives the same bytes
- [x] Two shapes, pages or masters with the same number: the later one gets another. Parts that lead to one another in circles come to an end

## Files from before 2013 (`visio/vdx`, `visio/vsd`)

- [x] vdx vsx vtx, one XML file of Visio 2003 to 2010, read and written. What was written of real files is valid by the schema `visio.xsd`
- [x] What only those files have (`SolutionXML`, windows, event lists) is kept and written again; what both have, such as `GlueSettings`, goes along to vsdx and back
- [x] Writing vdx: themes become the colors they come to, gradients the shading that is nearest. Glows, soft edges and what else Visio did not have then is left out, and `onWarning` says so
- [x] VDX keeps theme-based connector heads, closed paths that use other relative points, inherited field labels, gradient corners, page-aligned shading on rotated shapes and the middle color of mirrored gradients. It warns when a two-color shading can only approximate the fill or a gradient line needs a single color. A mirrored gradient keeps its three colors, but Visio mixes the tints between them another way, so it warns there too
- [x] Of 527 real drawings and stencils none is drawn differently after saving as VSDX. As VDX 108 are, by effects, gradients, compound lines and picture clips that Visio did not have before 2013, and `onWarning` names each of these
- [x] VDX replaces modern theme lookups inside formulas with their resolved values. Conditions, custom functions and references to ordinary cells can still respond to edits. Inherited formulas that use master-specific sheet references keep their resolved value.
- [x] vsd vss vst, binary, read: Visio 2000 to 2010, and Visio 5. There is no specification: how they are built was found by comparing files with what they are as vdx and vsdx
- [x] Of those: pages, backgrounds, masters and copies, groups, all rows of geometries, lines, fills, shadows, texts with their fields, styles, layers, pictures, connections, shape data, hyperlinks, comments, formulas
- [x] A part that breaks off or leads nowhere is left out with a warning
- [x] A small file that stands for many thousands of shapes by copies of large masters is refused
- [~] A few cells of vsd files are not found: `Copyright` and `HelpTopic` of some shapes, dates of timelines, some connections
- [~] Visio 2 and 3, including files outside a compound container and Traditional Chinese labels. Visio 4 and 5 preserve master order in the [UML stencils and templates](http://www.phruby.com/stencildownload.html). The 24 samples keep all 383 masters on VDX and VSDX reopen. A generated Visio 1 stream with a page, line and label matches libvisio 0.1.10. An original Visio 1 file is still needed.
- [-] Writing vsd: vdx and vsdx can say the same

## Drawings of Excalidraw (`visio/excalidraw`, `visio/board.ts`)

Such a drawing is a document with one page that is a board: no edges, and places below zero too. One unit there is 0.75 pt. What its file said is
kept with each shape (`own`), and writing says anew only what is different now. `excalidraw.fuzz.test.ts` edits drawings at random, writes and reads
them, and damages files; 698 public drawings and libraries came out as they went in, to the byte apart from white space.

- [x] Rectangles, ellipses, diamonds, lines, arrows with all heads, also curved and with corners, freehand strokes with pressure, texts, pictures with crop, frames, groups in groups, links, locks, opacity
- [x] Hachure, cross-hatch, zigzag and solid fills, roughness and seed, the look of new shapes (`appState.currentItem…`), background and grid
- [x] Texts of shapes and arrows are the text of the shape; what holds on to what is glue, at the same place and distance
- [x] Changed shapes get a new version, worked out of what was there: no clock and no dice, so several people who save the same drawing get the same file
- [x] New shapes with ids made of theirs. What Excalidraw has no word for becomes lines with the same outline, and `onWarning` says so: other shapes, gradients, other patterns, shadows, mixed letters
- [x] Pages of a drawing of Visio side by side, each in a frame; a board for export, PDF and pictures is one page as large as what is on it (`pages`)
- [x] Embedded pages are boxes with their link. Nothing is fetched
- [x] `currentItemRoundness` for new shapes and lines, and the separate `currentItemArrowType` for arrows. An explicit radius or route takes precedence
- [-] Elements that are deleted or that nobody knows here: kept, not shown

## Formulas (`visio/formula`)

- [x] Numbers with units, cells of the shape, of others, of pages, the document, masters and styles, by name or by number
- [x] A measured number compares numerically even when its spelling is preserved in XML. Elliptical arcs keep their axis convention through a resize, including nearly circular and very thin arcs.
- [x] Formulas resolve mixed-case and translated row names, including swimlane labels. Edits through those names keep the original row. USE accepts a master GUID with or without quotes.
- [x] Saved values and text fields update across pages and through other formulas. Page numbers and names on backgrounds follow the foreground, including number formats and universal names
- [x] `THEMEPROP` reads Embellishment and MultiFormat from the current variant. Control formulas can use the name of their own row without a prefix
- [x] A group member inherits scheme and variant indices through its group. Fill styles supply Quick Style selectors for lines and text too. Disabled categories inherit the next style.
- [x] Themed gradient rows can be replaced individually. Deleted rows suppress inherited stops. A missing effect or connector scheme with index zero uses the built-in formats.
- [~] Background colors of non-pattern fills under a manually selected hatch can depend on a built-in Visio theme missing from the package.
- [x] A page can combine the color, effects, font and connector schemes of different theme parts. Quick style samples use the same combination. Changing a theme keeps parts in use elsewhere.
- [x] `THEME` reads the older fixed palettes, effects and custom scheme masters. `THEMECBV` applies gradient stops to a data graphic’s color. Formulas distinguish a palette index from the fractional value for no color.
- [x] `FONT` and `FONTTOID` resolve drawing font names. `DEPENDSON` accepts shape references and contributes zero to arithmetic.
- [x] [`EVALCELL`](https://learn.microsoft.com/en-us/office/client-developer/visio/evalcell-function) calls custom formulas on the same or another sheet. [`ARG`](https://learn.microsoft.com/en-us/office/client-developer/visio/arg-function) supplies named values and defaults. Path offsets and text contrast update with their inputs.
- [x] Functions for numbers, texts, dates, colors, points and angles, conditions, and those about shapes, pages, the document and themes
- [x] Format pictures for numbers, units, fractions, dates and texts
- [x] Dimension labels follow changes of units and precision, including a unit selected by INDEX, a zero added to a length, and the same length in another shape’s field. VDX retains a copy’s unit override when the number matches the master.
- [x] Errors as values, `ISERR` and its like; formulas that go round in circles come to an end
- [~] `./dev light node tools/visio/cells.ts directory` compares freshly evaluated ShapeSheet formulas against saved values.
  With 54 modern controls, 33,049 agree and 92 differ. It lists 530 unresolved calls, 189 cases with no directly comparable
  value and 482 actions separately. With `--legacy`, the same collection includes 40 more files, with 100,564 agreements and
  307 differences in all. Agreement includes equivalent palette colors, measurements, points and curves.
- [x] Action results change only on invocation. The shape menu can toggle saved state, choose a list item, or set cells on a shape, another shape or the page with `SETF`, including conditional and compound choices
- [-] Commands that require external programs, add-ons or Visio itself (`RUNADDON`, `CALLTHIS`, `DOCMD`) are kept but never run
- [-] Names of functions and cells in other languages: files have the English ones

## Looks (`visio/resolve`, `visio/layout`)

- [x] Oblique shadows project about the bottom of the painted shape on the page, even inside a rotated group. Scale stops at 200%. An outline with no fill casts its label too. Checked against [Visio 16 shadow measurements](https://github.com/christophervr/ooxml/blob/044ee20f93f7acd0179d76d3690aaa71ee8b1058/src/core/visio/__fixtures__/shadow-kinds-native.json).
- [x] What a shape has from its master, its styles and the theme, with quick styles and variants
- [x] Geometries: lines, arcs, ellipses, elliptical arcs, splines, NURBS, polylines, infinite lines, relative rows; several in one shape, with and without fill or line
- [x] Straight segments share the remaining length in pen order when a corner radius will not fit. Closing turns come last and only a single-part section rounds through the starting point. Checked against [31 Visio corner cases](https://github.com/christophervr/ooxml/blob/044ee20f93f7acd0179d76d3690aaa71ee8b1058/src/core/visio/__fixtures__/corner-rounding-native.json).
- [~] The transition from a straight line to an existing arc or Bézier still uses the original join.
- [x] Painting, picking and merging use one even-odd fill per shape. A pen lift leaves a gap in the line but joins the fill to the next part. Each ellipse starts a fresh contour. Checked against [Visio 16 fills](https://github.com/christophervr/ooxml/blob/044ee20f93f7acd0179d76d3690aaa71ee8b1058/src/core/visio/__fixtures__/fill-gaps-native.json) and [closed parts](https://github.com/christophervr/ooxml/blob/044ee20f93f7acd0179d76d3690aaa71ee8b1058/src/core/visio/__fixtures__/fill-closed-parts-native.json).
- [x] Colors, 23 hatches, 16 classic shadings and transparent gradients. The gradient spans the geometry sections that count for that fill or line, including outlines outside the shape box. Page-aligned fills stay upright in turned and mirrored groups. Measured against [Visio 16 gradient areas](https://github.com/christophervr/ooxml/blob/044ee20f93f7acd0179d76d3690aaa71ee8b1058/src/core/visio/__fixtures__/gradient-area-native.json) and [arrowhead colors](https://github.com/christophervr/ooxml/blob/044ee20f93f7acd0179d76d3690aaa71ee8b1058/src/core/visio/__fixtures__/line-gradient-arrows-native.json).
- [~] When a line and its fill both have gradients, the line can repeat from the page origin or start at the back of an arrowhead in Visio. The viewer currently starts the line gradient at the bounds of the lined sections.
- [x] Line patterns, widths and gradient stops from the theme or the shape. Dashes start on the closing edge of a single closed figure. The bands of a compound pen share round caps and follow the same dashes around corners. Below 1.125 pt or above 20,000 dashes or one million drawing commands per outline a single pen is used. Checked against [Visio 16 line measurements](https://github.com/christophervr/ooxml/blob/044ee20f93f7acd0179d76d3690aaa71ee8b1058/src/core/visio/__fixtures__/line-outlines-native.json).
- [x] The 45 built-in arrowheads in seven sizes. Size adds a fixed paper length to the line weight. A geometry with `NoFill` can carry one pair of heads, even across several parts or a closed curve. Checked against [Visio 16 marker measurements](https://github.com/christophervr/ooxml/blob/044ee20f93f7acd0179d76d3690aaa71ee8b1058/src/core/visio/__fixtures__/arrowheads-native.json) and [short lines](https://github.com/christophervr/ooxml/blob/044ee20f93f7acd0179d76d3690aaa71ee8b1058/src/core/visio/__fixtures__/short-arrows-native.json).
- [x] Each member casts its own shadow independently of the group. The group casts either its geometry or the assembled drawing. Soft edges only affect the group's own geometry. Reflections run down the page even after rotations and flips. Checked against [Visio group effects](https://github.com/christophervr/ooxml/blob/044ee20f93f7acd0179d76d3690aaa71ee8b1058/src/core/visio/__fixtures__/group-effects-native.json) and [shadow measurements](https://github.com/christophervr/ooxml/blob/044ee20f93f7acd0179d76d3690aaa71ee8b1058/src/core/visio/__fixtures__/fills-shadows-native.json).
- [~] With `DisplayMode` 0 a group effect can hide the members on screen. The printed page shows them without the effect. Layer-hidden content stays hidden in both outputs, even where Visio's PNG reveals it. VDX warns when it extends a group-only shadow to its members or drops inner shadows or blur.
- [x] Texts: rows for letters, paragraphs and tabs, bullets, margins, turned blocks, fields that say what is so now, a background behind the text
- [~] `TEXTWIDTH` and `TEXTHEIGHT` measure along and across the writing direction, including the margins and paragraph mark. Font fallback and some vertical breaks can still differ from Visio. The rule is that of Visio 2003 and later. Visio 2002 and earlier left out the paragraph mark, so what those files have saved is narrower by about a space, 2.2 pt for letters of 8 pt. The saved size stays until the text itself is changed.
- [x] Mixed-direction lines expand after the last tab. Hebrew words stay whole, including next to Latin letters. Checked 212 positions and 62 text dimensions against [Visio 16](https://github.com/christophervr/ooxml/blob/044ee20f93f7acd0179d76d3690aaa71ee8b1058/src/core/visio/__fixtures__/mixed-direction-native.md).
- [x] Character overlines, single and double underlines and strikethroughs. Checked 189 spans across horizontal and vertical text, mixed fonts and raised or lowered letters on open and after both XML saves against [Visio 16](https://github.com/christophervr/ooxml/blob/044ee20f93f7acd0179d76d3690aaa71ee8b1058/src/core/visio/__fixtures__/text-decorations-native.md).
- [~] Vertical text centers each letter in its column and uses the font's vertical advance for upright letters. Hebrew and Arabic words follow paragraph order. Checked against [Visio 16 glyph positions](https://github.com/christophervr/ooxml/blob/044ee20f93f7acd0179d76d3690aaa71ee8b1058/src/core/visio/__fixtures__/vertical-text-native.md). Punctuation uses turned or shifted horizontal glyphs in place of some vertical variants.
- [x] Pictures, among them metafiles; what an embedded object shows
- [x] Named picture clips follow a hidden or visible geometry, including holes, rounding and parts outside the frame. VDX warns and falls back to a rectangular crop. Checked against [35 Visio 16 picture crops](https://github.com/christophervr/ooxml/blob/044ee20f93f7acd0179d76d3690aaa71ee8b1058/src/core/visio/__fixtures__/picture-clipping-native.json).
- [x] Picture adjustments in stored pixel order, with mirrored borders, brightness and contrast followed by gamma and transparency. Checked against [Visio 16 color patches and filters](https://github.com/christophervr/ooxml/blob/044ee20f93f7acd0179d76d3690aaa71ee8b1058/src/core/visio/__fixtures__/picture-adjust-native.md).
- [~] Denoise is skipped for indexed PNG and GIF. Raw SVG without decoded pixels approximates blur and sharpening and skips denoising. Print and SVG export can embed the adjusted bitmap.
- [x] Groups in groups, mirrored and turned; scales of pages; pages that lie behind; layers that are not seen or not printed
- [x] Canvas, SVG, PDF and print, as for every document here
- [x] After a change only what is different is painted: with a thousand shapes on a page some 2 ms
- [x] Lines and fills as if drawn by hand (Sketch): bowed strokes, twice over, the same ones each time from the seed of the shape. The changes of width along a line are not shown
- [x] Front and back bevels, lighting, contours, depth, parallel, oblique and perspective rotation. A label can stay flat. Picking follows the projection, including sides and grouped shapes. Selection rectangles use the scale at the centre under perspective. VDX warns when it leaves out these effects
- [x] Lines that jump over others where they cross: arcs, gaps and corners, by what the page and the line say. Curved lines do not jump
- [x] [Connector policies](https://learn.microsoft.com/en-us/office/client-developer/visio/conlinejumpcode-cell-shape-layout-section) can nominate the other line or suppress both. Each segment uses its own axis for size, including zero. [Polygonal jumps](https://learn.microsoft.com/en-us/office/client-developer/visio/linejumpstyle-cell-page-layout-section) have two through seven sides.
- [x] Header and footer in the margins of every page of a PDF and in print, with their codes for pages, names and dates
- [x] Custom fills from a master (`USE("…")`), tiled, centered or stretched to the outline, with the drawing scale and pattern color
- [x] Line ends made from masters, at the pin, in line or upright, fixed to scale or sized with the line
- [x] Master line patterns that bend, tile rigidly, stretch along the path, or leave the line behind the copies. Text and pictures inside a bent tile stay on its tangent. Very small patterns fall back to a regular line above 20,000 copies or one million drawing commands per outline
- [~] Existing data graphics driven by ShapeSheet formulas follow edits to shape data and size. The native test checks 15 labels, bars and icons on five [stencil shapes and groups](https://github.com/ChristopherVR/ooxml/blob/044ee20f93f7acd0179d76d3690aaa71ee8b1058/src/core/visio/__fixtures__/data-graphic-owners-native.md) before and after both saves. Creating and applying a data graphic from a template remains open.

## Editing (`visio/edit`)

- [x] New shapes by any outline that DrawingML has a name for, texts, lines, pictures; copies of masters, from the drawing or from a stencil
- [x] Move, resize by eight handles, turn, mirror, exact places, align, distribute, order; locks count
- [x] Group and ungroup, also copies of masters, which then say all by themselves
- [x] Connectors, straight, with corners or curved, glued to a point of a shape or to the shape as a whole; they follow, and go around what stands in their way
- [x] Delete: lines let go, groups left empty go, formulas that asked for the shape stay at what they had
- [x] Copy, paste and duplicate, with masters, styles, layers and pictures, and glue among the copies. What is copied is a file of its own
- [x] Fills, lines, ends, shadows, glows, soft edges; back to what the style says
- [x] Text with everything that `core/text/edit` has, for some letters or whole shapes; fields. Labels of lines are as large as what is in them
- [x] Any cell, with a value or a formula. All that goes by it is worked out again, in other shapes too
- [x] Shape data, layers, links, locks
- [x] Pages: add, copy, delete, move, rename, size, scale, fitted to what is on them, one behind another
- [x] Undo and redo, and several people at once: `editDrawing`, `repair`
- [x] Lines go around shapes, and those that would run along each other are moved apart. Corners can be moved by hand and stay; `resetRoutes` finds new ways, `reverseLines` turns lines around
- [x] A line stays as it is until something moves that it goes by: with another color or a new shape on the page none of 695 lines in files of others goes another way
- [x] Containers and lists: what is in them comes along, they grow with it, and shapes are put in, taken out and lined up; lanes; callouts that point at their shape
- [x] [LISTORDER](https://learn.microsoft.com/en-us/office/client-developer/visio/listorder-function) counts from one and returns −1 outside a list. Members share one index that follows reordering, deletion and renamed references.
- [x] Laying out a page or some shapes by itself (`tidyShapes`): as a flow, a tree, a circle or a grid; the same distance between shapes (`spaceShapes`); a shape put into a line, two shapes swapped
- [x] Twelve themes of our own with four variants each, also for drawings without one, themes from given colors, quick styles by the theme, the color of a page
- [x] Another shape in place of one, which keeps number, text, data, look, layers, containers, comments and lines (`replaceShapes`); the look of one shape for others (`copyLook`, `applyLook`)
- [x] Union, combine, join, fragment, trim, intersect and subtract of outlines (`mergeShapes`), and lines beside them at a distance (`offsetShapes`), as Visio makes them in 25 recorded drawings each.
  Join makes one path of lines that end at the same point; crossings stay as they are. Fragment makes a shape of every place that lines close in, also of holes and between lines without a fill.
  Trim cuts every outline where it meets another or itself; straight pieces are lines with two ends. Neither makes pieces narrower than a ten thousandth of the smallest shape's smaller side
- [-] Where nothing would be left, Visio takes the shapes away; here nothing changes. Offset draws nothing beside geometry that is not shown, and nothing on a side without room, where Visio leaves bits of lines
- [x] Masters made of shapes, renamed and deleted: copies of one that goes stay as they look. A stencil out of masters (`stencilOf`, written as vssx)
- [x] Comments on pages and shapes, with answers and a mark for those that are done
- [x] [Auto Size](https://techcommunity.microsoft.com/blog/microsoft_365blog/automatic-page-sizing-in-visio-2010/237438/) adds whole sheets and removes empty outer sheets in the same undo step as moving or deleting shapes (`autoSizePage`). Print margins overlap between sheets as in tdf66421, tdf146684 and tdf163170.
- [ ] Whether Visio takes themes with numbers of our own, 200 and up, as it takes its own: not tried, for there is no Visio here
- [ ] Where a line crosses an ellipse right beside the point where a rectangle touches it, Visio leaves the ellipse whole; here it is cut (5 of 40 recorded cases)
- [ ] Offset by more than the bends of an intricate curve allow can leave a corner in the wrong place: about one in a hundred curves made at random

## Working on a drawing (`visio/input`, `ui/visio`)

- [x] Select, also by a frame or more with Shift; into groups by another click; move, resize, turn, bend lines and take the yellow handles of a shape, with guides, a grid and Shift for straight ways
- [x] Shapes, lines and texts that are drawn, dragged out of a library or put down by a click; the arrows beside a shape put the next one there with a line
- [x] Writing in a shape or on a line, with everything that text has here; the keyboard for all of it, and fingers and pens on a screen that is touched
- [x] Copy and paste among drawings, sketches and files, pictures, text from Excalidraw and flowcharts from Mermaid; files dropped on the page
- [x] By hand, with an eraser and a laser pointer that others see
- [x] Libraries: flowchart, blocks, networks, floor plans, UML, databases, BPMN and more, with a search; stencils from files; shapes of one's own that are kept with the drawing, or as a stencil
- [x] Panels for shape data, layers, comments and all cells; size and position; links; fields; containers, lanes and callouts; themes and quick styles; automatic layout
- [x] Another shape in place of one, shapes combined, the choices that a shape itself offers
- [x] Pages: add, rename, move, copy, delete, size, scale, background, header and footer, how lines cross
- [x] Page setup offers Visio’s [jump styles](https://learn.microsoft.com/en-us/office/client-developer/visio/linejumpstyle-cell-page-layout-section), separate directions and sizes as percentages of the line spacing. Connectors can override the page rule.
- [x] [Last routed](https://learn.microsoft.com/en-us/office/client-developer/visio/linejumpcode-cell-page-layout-section) follows the edited connector at a crossing. A saved arc, gap, square or polygon on a plain route records that choice through both XML formats. Display order breaks ties when there is no routing history.
- [x] Find and replace; zoom; several people at once, with what they select, drag and point at; to be read only, and back
- [x] Download as PDF, Visio, Excalidraw, PNG and SVG; print
- [x] A sketch has few of these: what Excalidraw has, and no more in sight
- [x] Scaled rulers use the page’s own units and zero point. Drag a [guide or guide point](https://support.microsoft.com/en-us/visio/use-guides-to-lay-out-a-drawing) from a ruler or its corner, then move it with the mouse or arrow keys. Delete and undo work on guides. VDX and VSDX retain them without adding them to printed pages. Moving a guide in both Visio 5 and 6 floor plans updates the wall intersections on a 1:48 scale.
- [ ] Pictures and data linked to a source outside; macros
- [ ] A presentation of the pages, one after another

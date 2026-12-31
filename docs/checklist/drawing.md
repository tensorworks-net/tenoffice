# Drawings

Shapes, pictures, tables and their text, shared by slides, sheets and Word (`core/drawing/`, `core/color.ts`, `core/ole/vml/`). ECMA-376 part 1 chapters 20 and 21,
part 4 for VML. Where the standard is silent, what counts is what PowerPoint draws: measured in the thumbnails that it saves in its files. "Kept" means written back
as it was, without being drawn. Editing is in `drawing/edit/`, charts in `core/chart/`, the binary form in `core/ole/art/`.

How alike (`tools/drawing/differences.ts`, the ink that both pictures share): 1,080 decks 0.846 with PowerPoint's thumbnails, the 100 in the middle 0.875. In a sample of 219, and in the
100 in its middle, by what is lost there:

| | all 219 | the middle 100 | whose it is |
|---|---|---|---|
| our picture as it is | 0.842 | 0.866 | |
| ours made as small, and a JPEG like theirs | 0.868 | 0.884 | |
| the most there can be: our picture with its own thumbnail | 0.927 | 0.924 | the thumbnail's: its size, JPEG |
| lost on text in Carlito, Liberation… for Calibri, Arial… | 0.047 | 0.031 | the lab's fonts: letters as wide, of another shape |
| lost on text in fonts that nothing here is like | 0.032 | 0.045 | the lab's |
| lost on areas, their edges and thin lines on them | 0.034 | 0.023 | the thumbnail's: no line is thinner there than a pixel, and edges blur |
| gradients, effects, metafiles, photographs, patterns, other text and lines | 0.021 | 0.016 | mixed: most is moved by less than two pixels |
| of all these, what has nothing like it two pixels around | 0.016 | 0.006 | what can be ours |

So without the fonts and the thumbnail's own the middle would be alike to 0.99, if what is only moved is theirs too: no shift is common to them. Some fifty were looked at one by
one, first those of the middle, then those with most that has nothing like it. Ours were the end of a chart's axis and the camera of a diagram, which are corrected, and these, which are
not: the way between two colors of a gradient (below), the size of a 3-D chart (`Chart_3D (Column).pptx`). The corrections since then, over the 270 decks up to 500 KB (2026-12-26): 0.846 before, 0.848 after; seven won more than 0.02, and one lost
it: [ ] `govdocs1-by-type/pptx/981/981539.pptx`, 0.753 to 0.673, all of it in text in a twin of its font, for a reason not found yet. The larger decks, and Word's thumbnails, were not compared again.
Of the fonts that nothing here is like, these cost most in the 270 (all their losses together, and in how many decks): Calibri Light 5.11 in 35 (`HandoutExample.pptx`), Aptos 0.83 in 15 (`text-highlight.pptx`),
Aptos Display 0.35 in 5 (`rich.pptx`), 新細明體 0.34 in 1, Georgia 0.17 in 4 (`010.pptx`), Gill Sans MT 0.14 in 3 (`0075-pptx.pptx`); the others 0.12 and less.
Word's metafiles (163 documents, without the frame that Word draws around the page): 0.821, the middle 0.847; 0.978 would be the most.

## Color (`core/color.ts`, `ooxml/color.ts`)

- [x] Theme colors through the color map, the placeholder color, preset names (all 140 and their dark/light twins), system colors, RGB, HSL, scRGB
- [x] The indexed palette of spreadsheets, and one of the file's own; colors that Excel 2010 and later write for old ones, with their number and the changes already made
- [x] Changes: `tint`, `shade`, `comp`, `inv`, `gray`, `gamma`, `invGamma`, and `hue`, `sat`, `lum`, `red`, `green`, `blue`, `alpha` with `Mod` and `Off`; in the order in
  which they are written. `tint` and `shade` count light, the others HSL
- [x] The tint of spreadsheets, Word's `themeTint` and `themeShade` (`core/color-shades.ts`), rounded as each application does it, which nothing documents. PowerPoint
  goes to the nearest of the exact values (of the plain colors in a sample of its files that tell the three apart, 11 files have these, 2 Word's, none Excel's). Excel counts as Windows' color dialog does, with 240 steps each for hue, luminance
  and saturation: all 85 shades of its galleries that are known, and most of its files with such colors in that sample (25 of 47).
  Word has 1530 steps and cuts off: all 482 shades that it wrote beside `w:themeTint` and `w:themeShade` in the corpus, where the nearest was right for 97
- [~] `lumMod` and `lumOff` go to the nearest in all documents. Word has its own way for them too, at least in what it writes for old versions beside its drawings (20 of 20 colors): a difference of 1 of 255
- [~] A system color is what the file last saw (`lastClr`), else that of a plain Windows; the colors of the reader's own system are not asked for
- [~] scRGB and HSL are read, and written as RGB

## Reading and writing DrawingML (`ooxml/`)

One reader for `p:`, `xdr:`, `cdr:`, `dsp:`, `wps:`, `wpg:`, `wpc:` and `pic:`; for writing one says which.

- [x] Names, descriptions, hidden, decorative, locks, placeholders; ids unique in the document and their old numbers in the file
- [x] Place, size, rotation, mirroring; groups in groups with coordinates of their own
- [x] Canvases of Word with what is behind them (`wpc:bg`, `wpc:whole`). Where there are only groups, that is a rectangle in the group
- [x] Preset and custom geometry: adjustments, guides, handles, connection sites, text rectangle, several paths with their own fill and stroke
- [x] A line around a picture lies outside of it, as in PowerPoint; around one that has a bevel or depth it is on the edge, as around shapes
- [x] Fills: none, solid, gradient, picture, pattern, that of the group, that of the slide's background. A gradient that names no colors has those of the shape's style
- [x] Lines: width, dashes (preset and custom), caps, joins, compound, alignment, both ends
- [x] Effects: outer and inner shadow, glow, soft edges, blur, reflection
- [~] `a:prstShdw`, the twenty shadows of old versions (3 files of the corpus): the plain shadow of its color and distance, and written as that
- [x] `a:fillOverlay`, with its five ways of blending
- [~] `a:effectDag`, a graph of effects (in no file of Office's): those in it that a list could hold are drawn, each by itself, and the graph is written back as long as
  nobody changes them. What feeds one effect to another (`a:blend`, `a:xfrm`, `a:relOff`…) is left out
- [x] Style references, theme and color map, theme overrides; what a theme lacks is taken from Office's own
- [x] Pictures: embedded and linked, SVG with its bitmap, crops (also negative), stretched and tiled, opacity, grayscale, threshold, brightness, duotone, one color replaced
- [x] Office 2010's corrections and artistic effects (`a14:imgLayer`): read and written with their numbers and the picture before them; it is drawn as it is saved, which has them applied. To change
  them see "Changing pictures" below
- [x] SVG pictures whose style sheet names the theme's colors, as Office's icons do (`core/paint/themed.ts`): they take those of the slide
- [x] A PowerPoint cameo crops its poster to fill the frame without stretching it, as in both camera shapes in the thumbnail of `PresCameo.pptx`
- [x] Sound and video: from the file or linked, trimmed, faded, with bookmarks and volume; captions kept
- [~] A sound given as `a:wavAudioFile` is written as `a:audioFile`
- [x] Links on click and hover: addresses, slides, places, actions, sounds kept
- [x] Connectors with the shapes that they join
- [x] Tables: spans, borders with diagonals, insets, anchoring, direction, the style by id or in the table
- [x] Charts (by `core/chart/`), embedded and linked objects with their picture
- [x] SmartArt: its data kept, drawn from the shapes that Office saved with it (`dsp:drawing`)
- [x] Equations in SmartArt remain editable with a text alternative for readers before Office 2010.
  When a node lacks `dgm:t`, the labels in the preview also supply the outline text if the `presOf` connections
  identify one box for that node or one paragraph per node in a shared box. The preview keeps its own formatting.
  An invalid node ID can be restored from a single missing child, and a transition can recover its connection ID.
- [~] SmartArt without those shapes, as PowerPoint 2007 writes it: laid out by its definition (`diagram/`), with what somebody moved, turned or resized by hand.
  Where files have PowerPoint's own shapes to compare with, 90 % of the boxes in 160 diagrams are where PowerPoint has them and 88 % of the texts have its size.
  What differs without a fault of ours: drawings that were stretched, are older than their data or their frame, or were saved by other programs. What is ours: letters
  that we measure otherwise, which moves what goes by them (`process1`, `orgChart1`), headers of `hList1` that somebody made taller, and how far boxes of `radial2`
  go sideways that somebody widened
- [x] What is changed on the single shapes of SmartArt, and not on its outline, is in the file: texts, how they stand and sizes chosen for their
  letters (`custT`) go to the points, looks, places, sizes and turns to the boxes, and
  the saved drawing says the same (`diagram/settle.ts`; `test/smartart-shapes.test.ts` in docx, pptx, xlsx and xlsb, `test/smartart-shapes.corpus.ts` with real files).
  When the saved drawing puts a caption in a shape of its own, that shape edits the points it labels, even after clearing the text and reopening.
  What it cannot say (a shape is gone or hidden, two points have become one) makes ordinary shapes of it. If the outline was edited too, both are merged, and what
  cannot be is lost with a warning
- [x] The diagrams of PowerPoint 2002 and 2003 (`com:legacyDrawing`: VML, and texts in the form of .ppt files) become groups of shapes (`slides/pptx/old-diagrams.ts`)
- [~] PowerPoint 2007 annotations stored only in VML (`Ink2.pptx`) appear as editable freeforms.
  Each shape keeps the original pen data in an extension. PowerPoint 16 retains that data on save
  and edits the paths with its shape tools. The highlighter follows the opacity in the VML.
- [x] Ink: kept, drawn from its picture, which is larger than the strokes' frame by the width of the pen
- [x] Slicers, timelines and other objects that we do not know: kept, drawn as what the file has for older versions, a picture or a shape
- [x] ActiveX controls on slides: kept, drawn from their pictures, on top of the shapes
- [x] Alternate content: the first choice that is understood, else the fallback; written again with a fallback where older versions need one
- [x] The picture that a chart of the newer kinds (waterfall, funnel…) has for older programs is written again for as long as the chart is not changed; without one they get an empty box
- [x] What is not understood, extensions first of all, is kept with the parts that it refers to and goes back to its place
- [~] A change to an object leaves what is kept of it as it was, even if that no longer fits

## Text in shapes (`ooxml/text.ts`)

- [x] Body: insets, anchoring, wrapping, columns, rotation, `upright`, seven directions, fitting, overflow, warps
- [x] List styles with nine levels; paragraphs, runs, line breaks (also line ends inside of `a:t`), fields, math (`a14:m`), also with a version for older programs beside it
- [x] `a:defPPr`: kept and without effect, as in Office ([MS-OI29500] 2.1.1383)
- [x] All paragraph properties: alignment, indents, spacing in points and percent, tabs, right to left, bullets (character, 41 numberings, picture) with font, size and color
- [x] Where lines with other spacing stand, as PowerPoint 2021 says (5 fonts, 20 spacings, top, middle and bottom, to 0.1 points): a quarter of such a line is below its baseline, and the last
  one counts only as far down as its letters reach. Shapes that fit their text are 1034/1024 times as high as text and insets
- [x] All run properties: fonts for four scripts, sizes, underlines and their color, strikes, capitals, spacing, kerning, baseline, highlight, fill, outline, effects, links
- [x] The line of an underline (`a:uLn`): its color, how thick it is, its dashes
- [x] Links in the theme's color, or in the text's own (`hlinkClr`)
- [x] Links on hovering over text (`hoverLink`), which a slide show follows when they are pointed at
- [~] The paragraph properties inside of a field (`a:fld/a:pPr`), a copy of the paragraph's: left out
- [x] The body properties of the text in a table's cell (`a:tc/a:txBody/a:bodyPr`): kept, and without effect as in PowerPoint, for the cell has its own. Its list style counts

## Geometry (`geometry/`)

- [x] All 187 preset shapes and 40 text warps, from the definitions of the standard (`tools/geometry/presets.ts`). They are loaded where something is drawn; without them a
  shape is a rectangle. One correction: the text rectangle of `pie`, two sides of which the standard has exchanged
- [x] All 17 formulas; guides that refer to each other end
- [x] Arcs as curves, once around at most; paths with coordinates of their own, `lighten` and `darken`
- [x] Text rectangles, connection sites with their angles, handles (straight and polar) with their limits
- [x] The shape types of VML and of the binary drawings, from and to presets, or drawn out where there is none

Checked by rendering all presets, at their defaults and with every handle at both ends, beside LibreOffice (`tools/drawing/sheets.ts`).

## Painting shapes (`paint/`)

- [x] Solid fills, with the theme's look and its color
- [x] Gradients, linear (also `scaled`), circular from any focus, rectangular and along the shape's box; turning with the shape or not. Measured in PowerPoint's pictures:
  two colors, there or there and back, mix light, eased at both ends; three and more mix evenly by their numbers
- [~] In three files of 2010 and later (`WaveFormTheme`, `GradientStyleExample`, `Theme.pptx`) two colors meet in the middle otherwise, by up to 20 of 255. What decides it
  was not found
- [~] `path="shape"` follows the outline of the shape, by what the standard says: no thumbnail of PowerPoint has one to compare with. With translucent colors, on
  lines and on text it is drawn as rectangles
- [x] A gradient over a part of the shape (`a:tileRect`) is repeated, or mirrored (`flip`)
- [x] Circular gradients whose focus has a size or is outside of the circle, as ellipses; if a color is translucent, only the middle of the focus counts
- [x] The 54 patterns, which never turn with the shape. 48 compared with PowerPoint by their density, the bits of a few taken from Word
- [x] Pictures as fills: stretched with insets, tiled with offset, scale, alignment and mirroring, turning or not
- [x] Dashes, caps, joins; double, triple and thick-thin lines; lines inside the edge; ends of six forms in nine sizes, scaled as Office does with thin lines; lines too thin to
  be seen (under 0.1 pt) as thin as the device can
- [x] Compound lines with arrowheads: the lines end where the head begins
- [x] Shadows (with scale, skew, anchor; turning with the shape or not), glow, soft edges, blur, reflections, inner shadows (under the shape's line; over what is
  translucent as well, as in PowerPoint, but not over bodies with bevels)
- [-] Another direction for a reflection to fade in than downward (`fadeDir`): in no file, and nothing in PowerPoint's window sets it
- [x] Groups: fills and effects of the whole, mirrored and turned
- [x] 3D (`paint/depth/`): the 62 cameras, measured in PowerPoint's thumbnails, those with a perspective too (what is nearer is larger, letters and pictures
  included); extrusions in their color, contours, bevels above. For shapes, lines, pictures and text, WordArt too
- [x] All 27 light rigs, 15 materials and 12 bevels, measured in PowerPoint 2021 with gray and black half spheres, which face everywhere at once (47 looks differ by 3.0 of 255 on average,
  before by 14.0). All materials take the light alike and differ in their shine, their edge (`metal`, `softEdge` and the powders go over into white, `dkEdge` into black), the white in them
  (`powder`) and what shows through (`clear`, `translucentPowder`)
- [x] Old bodies (`legacy…`) as PowerPoint 2021 shows them: lights that stand about the viewer, half of the depth beside the shape, no lines around them. Their faces can be darker or brighter
  than in the thumbnails that old versions left. Of the lights in .doc, .ppt and VML it knows only the three strengths and nine places of the old dialogs, and takes all else for one from the front
- [x] What stands in space together (`paint/depth/stage.ts`): the members of a group that has a camera (`Group.scene3d`), and the shapes of a diagram before the camera of its
  style or the one that somebody chose for it (Flat, Sunset and Bird's Eye Scene; how near it is, is fitted to the only two thumbnails that tell, `Preservation.pptx` and
  `autoshape-case001.pptx`: the corners are 3 and 4 points from PowerPoint's on average, the farthest 6). They are hit where they are seen. The one group of the corpus with a camera
  (`393622.pptx`, an oblique one) has members without depth, so how PowerPoint shows such a group is not proven. `zoom` counts. In .ppt, .odp and .doc files each shape has only what it says itself
- [~] In a perspective, gradients, widths of lines and effects are those of the nearest plain slant, because a scene's items have one matrix each
- [~] Hit testing and handles know the face of a body, not its sides
- [-] Bodies that pierce one another or themselves, shadows of a body on itself, mirrored surroundings: everything is painted as flat pieces from back to front.
  It would take a painter that knows the depth of each pixel. The bevel at the back (`a:bevelB`) is kept, not drawn
- [x] Hit testing: honors rotation, cameras, unfilled shapes, groups; bounds and handles for selection
- [x] In gray, and in black and white (`paint/tones.ts`), as PowerPoint and Word show and print it: `withoutColors(scene, view)` makes it of a finished scene, by what each
  shape says of itself (`bwMode`, all ten). By themselves letters and lines are black, fills gray or white with a frame, pictures and charts gray, backgrounds left out.
  Compared with nothing of Office's, which keeps no picture of it: after how its menu describes them
- [x] Numbers that cannot be (sizes below nothing, levels, list starts, colors far out of range) do no harm: `test/drawing.fuzz.ts` paints slides of the
  corpus with spoiled ones

## Painting text

- [x] Insets, anchoring, centering, columns, no wrapping, clipping; one line about the place where a shape has no width
- [x] Text turned with the shape, against it, by itself, or upright; never upside down where PowerPoint does not have it so
- [x] Text turned by its shape's camera, about the middle of its own lines, WordArt too; or flat in front of it (`a:flatTx`)
- [x] Vertical text in seven directions; stacked letters with PowerPoint's distances
- [x] Shrinking on overflow: the scale of the file, or found anew in PowerPoint's steps; shapes that grow with their text, to the height that
  PowerPoint gives them (369332 EMU for a line of 18 points)
- [-] The dots of `vertOverflow="ellipsis"`: clipped without them. In the corpus it is charts that say it, whose texts have no box to overflow
- [x] `spcFirstLastPara`, in points and percent
- [x] An optional hyphen is only seen at the end of a line, as PowerPoint 2021 has it. (The thumbnail in `testOptionalHyphen.pptx`, made by an older one, shows it in the middle of a word too)
- [x] List styles, bullets and numbers that go on or start over
- [x] The symbol font (`a:sym`) for the characters U+F000 to U+F0FF only
- [x] Marks at the ends of Hebrew and Arabic runs go along with them, by the run's language
- [x] Fills of all kinds, outlines and effects on text; gradients begin anew with each line, as in PowerPoint
- [x] WordArt: all 40 warps, for fonts that come from files. Text along an arch, a circle or a button follows its paragraph's alignment. That of old files (VML
  and the binary drawings) fills its form with its letters, or with its lines and the room around the letters, as in Word's watermarks: without what the first line is higher than its font is large, and across a page in the middle by what is seen of it. Text that came from such
  WordArt (`fromWordArt`) has no insets where the file says nothing of them
- [~] Word 2021 uses Arial for a missing face in old WordArt. Untrimmed runs of capitals use the requested
  capital height even with substitute outlines (`tdf91687.doc`). Mixed-case runs keep the substitute's proportions.
- [x] WordArt in a font that is only there as the browser has it, without outlines: letter by letter, each with the matrix that comes closest, those that are bent much in up
  to sixteen pieces. All 40 forms; 0.76 to 0.92 like the one from outlines, the least on rings. Letters that join (Arabic) stay together and are bent as a whole. Looked at in Chromium, Firefox and WebKit
- [x] Equations (`a14:m`) in the line and by themselves, set by `core/math/` and shrunk with their text
- [x] Theme fonts by script (`a:font script="…"`), by the language of the text; if that has no letters of the kind, `core/fonts/` chooses

## What a person picks from Office's galleries (`edit/gallery/`, drawn by `tools/gallery.ts`)

As data with Office's names and headings, for an interface to show, and a command for each. All of them have been drawn and looked at.

- [x] Styles for shapes (42) and lines (21): `SHAPE_STYLES`, `LINE_STYLES`, `setShapeStyle`, which keeps the ends of lines
- [x] Styles for pictures (28): `PICTURE_STYLES`, `setPictureStyle`
- [x] Styles for WordArt (20): `LETTER_STYLES`, `setLetterStyle`, `letterPatch` for text in Word documents
- [x] Styles for tables (74): `tableStyles()`, for `setTableStyle`
- [x] Color schemes (24) and pairs of fonts (26) for a theme, twelve backgrounds: `setBackgroundStyle` of `slides/edit/design.ts`
- [x] Borders of pages that are made of little pictures (171, all that the standard names but `custom`): `borderChoices()`, `artBorders()` for `setSectionProps`
- [~] The last five styles for WordArt, which only PowerPoint has, are made after their names: the others have the numbers that Word writes
- [-] The 35 "presets" for shapes since Office 2016 (transparent fills, outlines without a fill): no file tells how they are defined. `setLook` makes each of them
- [-] Variants of a theme (`themeVariants`): parts of templates of Office's own, in no file here. Another color scheme, pair of fonts and background are what they consist of

## Merging shapes (`edit/merge/`)

- [x] Union, combine, fragment, intersect and subtract: `mergeShapes`, for slides `merging(how, environment)` in `slides/input/merge`. An entry point of its own. Curves stay curves; shapes that touch, share edges,
  have holes, are turned or mirrored; text without a box as its letters; a picture that is cut. The first that was selected gives looks, text and place
- [x] `test/merge.fuzz.ts`: areas add up, merging again changes nothing, 24 places each. Of 10,000 pairs from seed 10001 four failed (11473, 13837, 15165, 19236: a curve that comes back to where it was, taken
  for one that goes there directly), which are corrected and pass
- [x] The 10,000 pairs were run again (`./dev small node test/merge.fuzz.ts 10000 30001`): none fails

## Drawing by hand (`edit/pointer/modes/`)

- [x] A line of points becomes a smooth curve with few of them, closed if it ends where it began; the same for ink; and, if wanted (`{ shapes: true }`), a line, arrow, rectangle, ellipse, triangle or diamond that
  is recognized in it
- [~] Tried with lines made by tests, not with those of people's hands

## Changing pictures (`edit/effects.ts`, `core/image/effects/`)

- [x] Brightness and contrast, sharpness, saturation, temperature and the 22 artistic effects, computed here, with the picture before them kept as JPEG XR as Office does: `changeEffects`, `resetPictures`; recoloring and
  a transparent color: `recolorPicture`, `setTransparentColor`, `colorAt`. What there is to choose from: `gallery/corrections.ts`
- [~] Corrections have Office's colors; artistic effects are like Office's by their looks, not by their pixels. That PowerPoint takes the files back has not been tried, for there is none here
- [~] Removing the background: what goes on from the edges in one color, with lines drawn over what is to stay or go. It does for plain backgrounds, not for a person before a wood
- [~] They take their time, best spent in a worker: for 2.5 million pixels 0.1 to 5 s, Cutout 13 s, and as long again to keep the original
- [ ] No button or menu uses these yet, nor do merging and drawing by hand have more than their commands and tools
- [ ] Compressing pictures

## Taking a picture apart

- [x] A drawing by itself as SVG, PNG, JPEG or WebP: `writePicture(document, { drawings, type })`
- [ ] "Convert to shape" of an SVG: nothing is begun. A way that would do for metafiles too: read the SVG into a scene (`core/image/svg/`, giving a `Picture` as `emf.ts` does; `Styles` of `core/html` knows its style
  sheets, `parsePath` of `core/odf/paths.ts` its outlines), and make shapes of scenes, with `mergeOutlines` for what is clipped

## Borders of little pictures (`border-art/`)

- [x] Word's artistic borders of pages by their names, at their size, in the border's color if they have none of their own; as many as fit, corners, sides that differ; loaded
  only for documents that have some
- [-] The same pictures as Word's: they are Microsoft's and not in the file. Ours are motifs of our own that go by the names

## Speed

- [x] What has not changed is not painted again: the cells of a table, the members of a group, a diagram's layout. One object of 5,649 in a group moves in 1 to 8 ms
- [x] Of 23,672 shapes in every sixth presentation half take less than 0.21 ms, and 0.6 % more than 3 ms
- [x] Drawings of thousands of parts: 27 of 32,430 documents have 400 or more on a page (`tools/drawing/slowest.ts`). 14 of the slowest, of all three applications, in Chromium
  (`slowest.browser.ts`): 0.6 to 1.8 s to open, and 3.9 s with 20 MB of XML; at most 0.7 s to lay out all pages, and 1.9 to 3.6 s for the three with 130 pages and more;
  30 to 135 ms to paint the fullest page
- [~] Beveled or extruded text of several hundred letters takes 40 to 100 ms, very long texts that shrink to fit 30 to 55 ms: more than a frame, each time they change

## Tables

- [x] Rows are as high as PowerPoint made them, measured in its tables (`tools/drawing/table-rows.ts`): a line is 1.2 times its largest letters whatever its
  fonts. A trace that is missing in files from before 2007, which counted in whole 576ths of an inch, makes no row higher and breaks no line
- [x] Rows that grow with their text, spanned cells, the part of a style for each cell, borders where two cells meet, diagonals, the background and shadow of the table
- [x] Where a new cell starts partway along a merged edge, that cell determines the next segment of the border.
  Checked 40 horizontal and vertical arrangements in PowerPoint 2021, before and after saving.
- [~] Impress takes the wider border on a shared edge. When a longer merged cell meets several shorter cells
  with different border colors, Impress can repeat the first color where TenOffice retains the individual colors.
- [x] The 74 styles that PowerPoint knows without the file saying what they are
- [x] A table that names no style has PowerPoint's plain grid
- [~] Three of them (`{638B1855…}`, `{8799B23B…}`, `{AF606853…}`) have been seen in no file, and follow from the others
- [~] 3D bevels of cells: kept

## VML (`core/ole/vml/`)

- [x] Shapes, groups, lines, polylines, curves, arcs, rounded rectangles, ovals, images; types with formulas, by number or by path
- [x] Fills (solid, gradients, patterns, pictures), lines with dashes and ends, shadows, text on a path as WordArt; colors that are `none`, and two opacities of a gradient
- [x] Text boxes with Word's content or with HTML; those that go on in others; insets, direction
- [x] Embedded and linked objects of Word, read and written
- [x] Notes and controls of sheets: read here, written by `sheets/xlsx/comments.ts`
- [x] Handles, sideways and up and down or about a point
- [~] Those about a point are read from OpenDocument too, but not written there: its angles are in degrees, those of DrawingML in 60,000ths, and all formulas would
  have to change with them
- [x] Depth (`o:extrusion`), as that of the binary drawings, the part of it that lies before the shape too
- [~] Callouts (`o:callout`) and signature lines (`o:signatureline`): the shape or the picture is drawn, what it is for is not known
- [-] `o:gfxdata`, the same drawing as DrawingML, packed: newer files have that beside the VML anyway
- [-] Writing shapes as VML: Word reads DrawingML since 2010

## Drawings of Word in .odt, .doc and .rtf

Compared by the first pages of 134 Word files with drawings, written in each format and read again.

- [x] Places and sizes that are shares of the page, which .odt can say for sizes only: there places are in points, those of the page they are written for
- [x] Text goes around the outline of a shape where the file has no polygon for it
- [x] WordArt with the font, size and colors that styles of the document give it, which the old formats keep apart from the text
- [x] Diagrams as groups, with the room around their shapes; pictures that are only a link
- [x] In .odt the glow or shadow of a group is that of its shapes, but for those that lie on others
- [x] The room that a shadow, a glow, a reflection or a turn takes from the text (`wp:effectExtent`): in .odt it is part of the distance. .doc and .rtf do not say it, and it is
  worked out from the shape (`core/drawing/paint/reach.ts`), as it is after an edit: right to a pixel or two in 60 files that Word wrote. Shadows without a soft edge, those
  of old versions, have none, as in what Word makes of such files
- [x] One that is turned and lies on its side: what the file says is counted from the box that it lies in, but in files of Word 2007 from its box as it was before
- [~] A turned picture in the line has the room of the box around it. In .doc and .rtf it has its own box there, and not the one it covers as a shape with an anchor does (as LibreOffice reads .rtf; no file of Word's shows it)
- [-] Bevels in .odt, which has no words for them on shapes. Its depth is seen by Office's cameras, which
  look straight at a shape where LibreOffice's perspective has a place of its own to look from (compared in the 14 files of the corpus that have depth)

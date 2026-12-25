# Drawings

Shapes, pictures, tables and their text, shared by slides, sheets and Word (`core/drawing/`, `core/color.ts`, `core/ole/vml/`). ECMA-376 part 1 chapters 20 and 21,
part 4 for VML. Where the standard is silent, what counts is what PowerPoint draws: measured in the thumbnails that it saves in its files. "Kept" means written back
as it was, without being drawn. Editing is in `drawing/edit/`, charts in `core/chart/`, the binary form in `core/ole/art/`.

## Color (`core/color.ts`, `ooxml/color.ts`)

- [x] Theme colors through the color map, the placeholder color, preset names (all 140 and their dark/light twins), system colors, RGB, HSL, scRGB
- [x] The indexed palette of spreadsheets, and one of the file's own
- [x] Changes: `tint`, `shade`, `comp`, `inv`, `gray`, `gamma`, `invGamma`, and `hue`, `sat`, `lum`, `red`, `green`, `blue`, `alpha` with `Mod` and `Off`; in the order in
  which they are written. `tint` and `shade` count light, the others HSL
- [x] The tint of spreadsheets, Word's `themeTint` and `themeShade`
- [~] A system color is what the file last saw (`lastClr`), else that of a plain Windows; the colors of the reader's own system are not asked for
- [~] scRGB and HSL are read, and written as RGB

## Reading and writing DrawingML (`ooxml/`)

One reader for `p:`, `xdr:`, `cdr:`, `dsp:`, `wps:`, `wpg:`, `wpc:` and `pic:`; for writing one says which.

- [x] Names, descriptions, hidden, decorative, locks, placeholders; ids unique in the document and their old numbers in the file
- [x] Place, size, rotation, mirroring; groups in groups with coordinates of their own
- [x] Preset and custom geometry: adjustments, guides, handles, connection sites, text rectangle, several paths with their own fill and stroke
- [x] Fills: none, solid, gradient, picture, pattern, that of the group, that of the slide's background
- [x] Lines: width, dashes (preset and custom), caps, joins, compound, alignment, both ends
- [x] Effects: outer and inner shadow, glow, soft edges, blur, reflection
- [~] `a:prstShdw`: read as the plain shadow of its color and distance, and kept
- [x] `a:fillOverlay`, with its five ways of blending
- [~] `a:effectDag`: kept, not drawn
- [x] Style references, theme and color map, theme overrides; what a theme lacks is taken from Office's own
- [x] Pictures: embedded and linked, SVG with its bitmap, crops (also negative), stretched and tiled, opacity, grayscale, threshold, brightness, duotone, one color replaced
- [~] Office 2010's artistic effects, sharpness and color temperature (`a14:imgLayer`): kept, the picture is drawn as it is saved, which has them applied
- [x] Sound and video: from the file or linked, trimmed, faded, with bookmarks and volume; captions kept
- [~] A sound given as `a:wavAudioFile` is written as `a:audioFile`
- [x] Links on click and hover: addresses, slides, places, actions, sounds kept
- [x] Connectors with the shapes that they join
- [x] Tables: spans, borders with diagonals, insets, anchoring, direction, the style by id or in the table
- [x] Charts (by `core/chart/`), embedded and linked objects with their picture
- [x] SmartArt: its data kept, drawn from the shapes that Office saved with it (`dsp:drawing`)
- [~] SmartArt without those shapes, as PowerPoint 2007 writes it: laid out by its definition (`diagram/`). Where files have PowerPoint's own shapes to compare
  with (`test/diagrams.corpus.ts`), 27 of 33 diagrams have every box where PowerPoint has it. Apart are organization charts that somebody rearranged by hand,
  some radial layouts, and letters where ours are measured otherwise. A camera for the whole diagram (`dgm:spPr` of the document's point) is not used
- [x] The diagrams of PowerPoint 2002 and 2003 (`com:legacyDrawing`: VML, and texts in the form of .ppt files) become groups of shapes (`slides/pptx/old-diagrams.ts`)
- [x] Ink: kept, drawn from its picture, which is larger than the strokes' frame by the width of the pen
- [x] Slicers, timelines and other objects that we do not know: kept, drawn as what the file has for older versions, a picture or a shape
- [x] ActiveX controls on slides: kept, drawn from their pictures, on top of the shapes
- [x] Alternate content: the first choice that is understood, else the fallback; written again with a fallback where older versions need one
- [x] What is not understood, extensions first of all, is kept with the parts that it refers to and goes back to its place
- [~] A change to an object leaves what is kept of it as it was, even if that no longer fits

## Text in shapes (`ooxml/text.ts`)

- [x] Body: insets, anchoring, wrapping, columns, rotation, `upright`, seven directions, fitting, overflow, warps
- [x] List styles with nine levels; paragraphs, runs, line breaks (also line ends inside of `a:t`), fields, math (`a14:m`), also with a version for older programs beside it
- [x] `a:defPPr`: kept and without effect, as in Office ([MS-OI29500] 2.1.1383)
- [x] All paragraph properties: alignment, indents, spacing in points and percent, tabs, right to left, bullets (character, 41 numberings, picture) with font, size and color
- [x] All run properties: fonts for four scripts, sizes, underlines and their color, strikes, capitals, spacing, kerning, baseline, highlight, fill, outline, effects, links
- [~] The line of an underline (`a:uLn`): its color is used, the rest kept
- [x] Links in the theme's color, or in the text's own (`hlinkClr`)
- [~] Links on hovering over text: kept
- [~] The paragraph properties inside of a field (`a:fld/a:pPr`), a copy of the paragraph's: left out
- [~] The body properties of the text in a table's cell (`a:tc/a:txBody/a:bodyPr`): left out, the cell has its own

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
- [~] `path="shape"` follows the outline of the shape, by what the standard says: no thumbnail of PowerPoint has one to compare with. With translucent colors, on
  lines and on text it is drawn as rectangles
- [~] A gradient whose `a:tileRect` is smaller than the shape goes on with its last color; it is not repeated or mirrored (`flip`)
- [x] Circular gradients whose focus has a size or is outside of the circle, as ellipses; if a color is translucent, only the middle of the focus counts
- [x] The 54 patterns, which never turn with the shape. 48 compared with PowerPoint by their density, the bits of a few taken from Word
- [x] Pictures as fills: stretched with insets, tiled with offset, scale, alignment and mirroring, turning or not
- [x] Dashes, caps, joins; double, triple and thick-thin lines; lines inside the edge; ends of six forms in nine sizes, scaled as Office does with thin lines
- [~] A compound line with arrowheads is drawn as a single one
- [x] Shadows (with scale, skew, anchor; turning with the shape or not), glow, soft edges, blur, reflections, inner shadows (over what is translucent as well, as in PowerPoint, but not over bodies with bevels)
- [~] The direction in which a reflection fades (`fadeDir`): always downward
- [x] Groups: fills and effects of the whole, mirrored and turned
- [~] 3D: isometric and orthographic cameras slant the flat shape; perspective ones are taken for cameras far away; oblique ones look straight at it, unless the file turns them. Bevels are hinted at with light and shade
- [ ] 3D: extrusion, contours, materials and the light's color
- [x] Hit testing: honors rotation, cameras, unfilled shapes, groups; bounds and handles for selection
- [~] `bwMode` is kept; there is no black and white view
- [x] Numbers that cannot be (sizes below nothing, levels, list starts, colors far out of range) do no harm: `test/drawing.fuzz.ts` paints slides of the
  corpus with spoiled ones

## Painting text

- [x] Insets, anchoring, centering, columns, no wrapping, clipping; one line about the place where a shape has no width
- [x] Text turned with the shape, against it, by itself, or upright; never upside down where PowerPoint does not have it so
- [x] Text turned by its shape's camera, about the middle of its own lines, WordArt too; or flat in front of it (`a:flatTx`)
- [x] Vertical text in seven directions; stacked letters with PowerPoint's distances
- [x] Shrinking on overflow: the scale of the file, or found anew in PowerPoint's steps; shapes that grow with their text
- [~] `vertOverflow="ellipsis"`: clipped without the dots
- [~] `spcFirstLastPara`: only for spacing in points
- [x] List styles, bullets and numbers that go on or start over
- [x] The symbol font (`a:sym`) for the characters U+F000 to U+F0FF only
- [x] Marks at the ends of Hebrew and Arabic runs go along with them, by the run's language
- [x] Fills of all kinds, outlines and effects on text; gradients begin anew with each line, as in PowerPoint
- [x] WordArt: all 40 warps, for fonts that come from files. Text along an arch, a circle or a button follows its paragraph's alignment
- [~] WordArt in a font that is not there as a file is drawn as plain text
- [x] Equations (`a14:m`) in the line and by themselves, set by `core/math/` and shrunk with their text
- [x] Theme fonts by script (`a:font script="…"`), by the language of the text; if that has no letters of the kind, `core/fonts/` chooses

## Tables

- [x] Rows that grow with their text, spanned cells, the part of a style for each cell, borders where two cells meet, diagonals, the background and shadow of the table
- [x] The 74 styles that PowerPoint knows without the file saying what they are
- [x] A table that names no style has PowerPoint's plain grid
- [~] Three of them (`{638B1855…}`, `{8799B23B…}`, `{AF606853…}`) have been seen in no file, and follow from the others
- [~] 3D bevels of cells: kept

## VML (`core/ole/vml/`)

- [x] Shapes, groups, lines, polylines, curves, arcs, rounded rectangles, ovals, images; types with formulas, by number or by path
- [x] Fills (solid, gradients, patterns, pictures), lines with dashes and ends, shadows, text on a path as WordArt
- [x] Text boxes with Word's content or with HTML; those that go on in others; insets, direction
- [x] Embedded and linked objects of Word, read and written
- [x] Notes and controls of sheets: read here, written by `sheets/xlsx/comments.ts`
- [~] Polar handles (`v:h polar`) are not read; the adjustments they change are
- [~] Extrusion, callouts and signature lines: not drawn
- [-] `o:gfxdata`, the same drawing as DrawingML, packed: newer files have that beside the VML anyway
- [-] Writing shapes as VML: Word reads DrawingML since 2010

# Office Art, the binary drawings (`src/core/ole/art/`)

The shapes and pictures in .doc, .xls and .ppt files, read into the drawing model and written from it. [MS-ODRAW] is the specification; its chapters are named below.
What a file says about a shape beyond that (where it is on the page, its text, links) is the application's, which gives and takes it through `ArtHost` and `ArtWriteHost`.
All properties are in one table (`properties.ts`) that serves reading and writing. The old shape types and their formulas are shared with VML
(`core/drawing/geometry/old-shapes.ts`, `old-geometry.ts`). `[r]`: only read, `[w]`: only written.

`test/art.corpus.ts` reads the shapes of all .ppt files twice, from the old properties and from the DrawingML that Office put beside many of them, and compares.
Many .ppt files hold a small picture that PowerPoint made of their first slide (`tools/drawing/thumbnails.ts` puts ours beside it): the best word there is on how it draws.
Nothing of this has been opened in Office itself: what is written was checked with LibreOffice, by reading it again, and with rules from the specification that share
no code with the reader and that Office's own files keep to (`test/strict/art.ts`).

## Records (2.2)

- [x] Containers of the document (Dgg), of a drawing (Dg), groups in groups, single shapes, shapes in a line of text
- [x] Properties in three tables (FOPT, secondary and tertiary); new ones are written into the tertiary one, where older versions pass over them
- [x] Arrays with and without their header, and with elements cut to half their size (0xFFF0)
- [x] Numbers of shapes in clusters (FDGG, FDG), unique for the document; numbers that are there twice in sound files are told apart
- [x] Rules of connectors: which shapes a line joins, and where
- [-] Rules of arcs and callouts, deleted shapes, regrouping (FRIT, FPSPL), recently used colors, view state: for editing in old versions, not kept
- [x] Groups that go on for ever, records cut short, colors that refer to themselves: tested, and `test/ppt.fuzz.ts` damages real files

## Where shapes are (2.2.38–2.2.40, 2.3.18)

- [x] Anchors of children in the coordinates of their group, groups in groups, and children that have an anchor of the page
- [x] Shapes on their side (the box in the file is the one they cover), mirrored and turned ones, by the angle that is in the file. A picture in a line of text has no anchor and keeps its own box
- [x] Text in a shape that is upside down: in PowerPoint it turns with the shape, as in DrawingML; in Word and Excel it stays upright. Both ways. The letters of WordArt are the shape
  and are mirrored and turned with it
- [x] `closeGroup` `[w]`: the coordinates of a group are what the boxes of its children cover, as in 869 of 871 groups of real files. LibreOffice goes by the boxes alone
- [x] A nested group turns at the scale at which it appears on the slide. On 29 generated slides with rotations,
  flips and unequal scales, the largest difference in text position between PPT and PPTX in PowerPoint 2021 fell
  from 25.7 pt to 0.1 pt, measured by the top left of the rotated text rectangle.
- [ ] PowerPoint 2021 can turn text marked `upright` when opening a nested group saved to binary PPT.
  The equivalent PPTX keeps the text horizontal. The position check above covers text that turns with its shape.
- [x] `fillGroup` `[w]`: a chart or a diagram that becomes a group keeps its own box
- [-] Positions relative to the parent (2.3.19): in none of the 263 .ppt files looked at

## Outlines (2.3.6)

- [x] The 202 shape types: presets of DrawingML with their adjustments worked out for the size, or custom geometry where none looks the same
- [x] Freeforms: vertices, segments with all commands, formulas, adjustments, text rectangles, connection sites, handles; points where the shape stretches (limo) `[r]`
- [x] Arcs that only say where their points are, also those with numbers too large for two bytes
- [x] Freeforms that give no size for their coordinates (LibreOffice, POI): as large as their points
- [x] Presets that came with Office 2007 are written as freeforms
- [x] Freeforms are written in the coordinates they were drawn in, if their points are whole in these: they are read as the same again
- [~] Handles are read; written ones only come from the type of the shape
- [~] Callouts (2.3.3): the line goes where the adjustments say. How it is to follow the text box is not read

## Fills and lines (2.3.7–2.3.12)

- [x] Colors: RGB, scheme, system, of another part of the same shape, darker and lighter ones, and the theme's color with its tint (the `…Ext` properties)
- [x] Solid fills with opacity, all four gradients along a line, around a box, around the shape; focus, several colors, the opacity of both ends; an angle below zero has the colors the other way round
- [x] A gradient turns with its shape only if `fUseShapeAnchor` says so (as in all 89 shapes for which the DrawingML beside them tells it too)
- [~] A gradient around a circle is written as one around a box, with the DrawingML beside it. One wider than 800 points becomes a plain one in the old properties, since
  LibreOffice draws it white `[w]`
- [x] A fade of more than two colors has the two beside the list that come closest to all of it: LibreOffice reads no list, not even in PowerPoint's own files `[w]`
- [x] Patterns: bitmaps of 8 × 8 are recognized as the presets they come from, in both colors
- [x] Textures and pictures as fills, with their scale; the origin in the middle `[r]`. An offset is only in the DrawingML
- [x] Pictures that PowerPoint leaves out of the DrawingML beside a shape, for the old properties have them (4 of 207 in 100 files) `[r]`
- [x] Fill of the group for its children
- [x] Shapes filled with what is behind the slide (`fillType` 9), as `backgroundFill`; their own color stays for tables and for documents without such a background
- [-] Gradients in steps or softened (`fillShadeType`): LibreOffice and we draw them as others
- [x] Lines: width, color, opacity, dashes (named and own; beside those of one's own the nearest named ones for programs that know no others), compound lines, joins, caps, ends of six forms in nine sizes
- [x] Lines with one of the patterns; with another picture they are in their first color
- [-] Lines different on each side (2.3.9–2.3.12): 36 of 263 .ppt files have them, always switched off. Tables have lines of their own
- [-] What the document says about all its shapes (the Dgg's properties): can be read (`readDefaults`), but shapes do not go by it, seen on 430 shapes in 20 .ppt files and in .doc files

## Effects (2.3.13–2.3.16)

- [x] Shadows: offset, color, opacity, softness, scale, slant, which point stays where it is
- [~] Double and embossed shadows: only the first of the two (34 shapes of 263 files)
- [-] Perspective of shapes (2.3.14): in none of the 263 .ppt files looked at
- [x] Extrusions become the legacy cameras, lights and materials of DrawingML, as Office does it, and are written from these; those of WordArt are its letters'.
  From where they are seen and the color of their sides are as in PowerPoint's own pictures (the color counts although every file says that it does not)
- [-] Glow, reflection, soft edges, bevels: the format has none. They are in the DrawingML beside the shape

## Text and WordArt (2.3.21, 2.3.22)

- [x] Insets, anchor, centering, wrapping, direction, text turned by a quarter (in `.ppt` by its letters, `cdirFont`: PowerPoint 2021 knows no flow but that of East Asia), shapes that grow with their text
- [x] WordArt: text, font, size, bold and italic, alignment, spacing, warps with their adjustments. Its look is that of its letters
- [x] WordArt that fills its box with whole lines, also when it has DrawingML beside it, which does not say so
- [x] WordArt that is a title or another placeholder: an ordinary one in the old records, or LibreOffice shows none of it; the letters' look is in the DrawingML `[w]`
- [~] WordArt that stretches, shrinks or is set tight (`gtextFStretch`, `gtextFBestFit`, `gtextFTight`): shown as the warp has it. Compared with LibreOffice on few files

## Pictures (2.2.20–2.2.32, 2.3.23)

- [x] PNG, JPEG (RGB and CMYK), DIB, TIFF, EMF, WMF and PICT with their compression, in the file or in a stream of their own, or in the property itself
- [x] WMF with the header that files need, and without it when written; the size that a metafile is meant to be shown in
- [x] GIF is written as PNG, for there is no place for it. StarOffice's own metafiles (SVM, the pictures of embedded objects in 22 of 270 .odp) are drawn anew as EMF
  (`scene-emf.ts`), which Office and LibreOffice show `[w]`. For pictures of other kinds (SVG, WebP) the host is told
- [~] In such an EMF a fade is made of 48 stripes, and what lets the background through is mixed with white, for the format has neither `[w]`
- [x] A picture that nobody has touched is written with the very bytes it came with, packed as it was
- [x] Each picture is written once, with its checksum and how often it is used
- [x] Crop, brightness, contrast, gray, black and white, a transparent color (one of the picture as it is in the file), recoloring with one color
- [x] Links to pictures (`pibName`)

## The DrawingML beside a shape (`metroBlob`)

- [x] A chart that was pasted from Word into a .ppt is in Word's own element (`wp:e2oholder`), which PowerPoint does not read: it shows the picture `[r]`
- [x] Read: preferred when it is there, with its pictures, theme colors and the text of the host's records
- [x] What older versions see as a picture or a group has a larger box, for lines, shadows and what else stands out (all 17 diagrams in files of PowerPoint, by up to
  15 points on one side): size and place are those of the DrawingML, unless an older version has moved or resized it. Diagrams keep the shapes that Office drew
- [x] Written only for what the old properties cannot say (`enough.ts` reads them back and compares). It has its own copy of every picture and sound that it names,
  so with these it matters most: pictures in placeholders and as fills, embedded documents, sounds and the backgrounds of slides have none if the records say it all
- [-] What Office notes in pictures for itself (ids, how far they were made smaller, the fill they would have if they had one) and places to less than an eighth of a
  point: not worth a second copy of the picture
- [x] Charts, diagrams and tables: the whole of it on the group, and what older versions see in the group
- [x] Canvases of Word (`wpc:wpc`): their background is a rectangle in the group for older versions, and is known as that when it is read again
- [x] For a file that has no theme (`.doc`) the colors and styles of the theme are laid into it (`withoutTheme`)
- [x] The package as [MS-OI29500] 3.1.4 has it: the content types of Office, connectors as `p:sp`, and `drs/downrev.xml`. Its checksum is left empty, for which
  that says that Office goes by the DrawingML `[w]`
- [ ] The looks of text that only the DrawingML has (spacing, capitals, highlights, underlines other than single, gradients, outlines and effects of letters, columns).
  PowerPoint 2021 shows them only if the checksum is the right one, an MD4 of properties in an order that is not published: files of its own lose them when it is
  emptied, and show them whatever the one of the text says. Without the records of the text it shows them too, but then no other program has the text
- [-] The checksum by which Office notices that an older version has changed a shape: how it is worked out is not published. When reading, the DrawingML counts
- [x] Word shows shapes in `.doc` and `.rtf` by the old properties alone, also in files that it has just saved, and what it puts beside text boxes of old documents is often
  not true. There the DrawingML counts only as long as both agree on fill, line and fit; what only it has (glow, soft edges) is shown here, though not by Word

## Charts and diagrams as shapes

- [x] `sceneShapes` `[w]`: a chart, as it is painted here, as shapes and text boxes, set with the measures of Office's fonts. Effects and clipping are left out
- [x] Diagrams (SmartArt) as the shapes they consist of; text that has a place of its own gets a box of its own
- [~] Organization charts and other diagrams of Office 2002 and 2003 (2.3.17): their shapes and lines are read, not that they belong together

## Other properties

- [x] Name, description, hidden, locks, how a shape is printed in black and white. A title is only in the DrawingML beside the shape
- [~] Scripts, web components, signature lines, names from HTML (2.3.24, 2.3.25): in the table, but not in the model, and so not written again
- [-] Ink (`pInkData`): becomes the picture of it, unless there is DrawingML beside it

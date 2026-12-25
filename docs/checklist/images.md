# Pictures (`core/image`)

What a picture is, without decoding it; and everything that browsers cannot show, turned into something they can: metafiles into a scene
([MS-EMF], [MS-EMFPLUS], [MS-WMF], PICT from *Inside Macintosh: Imaging With QuickDraw*), other bitmaps into PNG.

`toDisplayable(media, fonts)` is the one door. It gives back the media itself, a converted one, a `Picture` (`{ width, height, scene, media }`,
in points; the media are the pictures inside of the drawing, under ids made of their content), or nothing. Each converter is loaded when
there is a picture for it, so a document without an EMF does not load the player.

Checked by the tests beside the code (`hostile.test.ts` damages a file of every kind in 150 ways), and by `test/images.corpus.ts`, which
compares with LibreOffice's rendering, lists the least alike and draws them side by side. Its references come from
`test/images.reference.ts`: pictures inside the corpus's documents, and the test files of other projects.

Where LibreOffice and Windows differ, Windows is followed, as far as the specifications tell. What shows most:

- Icons drawn with a mask and an XOR have a hole around them, not a black square
- Text stands where the spacing in the record puts it, with the letters as wide as they were, in whatever font there is
- Lines thinner than a pixel are as thin as the device can, not fainter
- What is in the Symbol font is drawn in Times, whose letters and widths go with it
- Patterns have the size of screen pixels, and patterns of one bit the colors of the time they are used

## What a file is (`sniff`)

- [x] PNG, JPEG, GIF, BMP, WebP (lossy, lossless, extended), TIFF and BigTIFF, ICO and CUR, SVG, EMF, WMF, PCX, TGA, JPEG XR, HEIF, AVIF,
  EPS, PICT (with or without the 512 bytes in front), bitmaps without a file header, gzip around any of them
- [x] Size in pixels, dpi, EXIF orientation; `naturalSize` in points
- [x] The type found wins over the one the document says: many `.wmf` in the corpus are PNGs

## EMF

- [x] Header: frame, bounds, device in millimeters or micrometers, and headers that contradict themselves
- [x] Map modes, windows and viewports, their scaling, world transforms, SaveDC and RestoreDC (relative and absolute)
- [x] Pens: cosmetic and geometric, dashes, custom dashes, caps, joins, miter limit; brushes: solid, hatched, patterns, DIB patterns
- [x] Lines, polygons, Béziers, PolyDraw and their 16 bit forms; rectangles, round rectangles, ellipses, arcs, chords, pies, AngleArc
- [x] Paths: begin, end, close, fill, stroke, widen, select as a clip, abandon
- [~] Text in a path is drawn when the path is filled or stroked; as a clip it is left out
- [x] Clips: intersect, exclude, offset, regions with every mode, meta region
- [x] Regions: fill, frame, invert, paint
- [x] Text: ExtTextOut in both widths, PolyTextOut, SmallTextOut; alignment, current position, escapement, spacing for each character,
  characters that rise (ETO_PDY), opaque and clipped rectangles, justification, underline and strikeout, right to left, symbol fonts
- [~] Text by the numbers of its glyphs: right for ASCII in fonts made like Microsoft's, a replacement character for others
- [~] Text with both directions in one record goes from left to right
- [~] Text turned glyph by glyph (orientation other than escapement) and vertical `@` fonts are drawn as lines of ordinary text
- [x] BitBlt, StretchBlt, MaskBlt, PlgBlt, StretchDIBits, SetDIBitsToDevice in bands, AlphaBlend, TransparentBlt
- [~] Raster operations are exact among pictures on the same place, and as if on white where they meet anything else
- [x] The XOR, black, XOR idiom for drawings cut to a shape
- [~] Pen modes (ROP2): the color they give on white
- [x] GradientFill: rectangles and triangles. Gradients drawn as bands (also in WMF and PICT) have no light lines between them
- [x] Palettes: create, select, set entries
- [x] SetPixel
- [-] ExtFloodFill: it would need to know what is there already
- [ ] SetLayout (mirrored devices)
- [-] Color profiles, color adjustment, OpenGL records, escapes, printer data

## EMF+

- [x] Files with both kinds of records: EMF+ is played, and EMF only where GetDC says so
- [x] Objects: brushes, pens, paths, regions, images, fonts, string formats, custom line caps; also spread over several records
- [x] Brushes: solid, all hatches, textures with every wrap mode, linear gradients (preset colors, blends, repeats), path gradients
  (a center, focus scales, repeats, a color for each corner of a polygon)
- [~] Path gradients of curved shapes are taken for ellipses, and get the average if there are several colors around them
- [~] Text is filled with one color, whatever its brush
- [x] Pens: width in any unit, dashes, line caps, arrows, custom caps, transforms
- [-] Pens aligned to the inside, and compound lines: drawn as one line in the middle
- [x] Every shape: rectangles, polygons, ellipses, pies, arcs, cardinal splines open and closed, Béziers, paths, regions
- [x] Points as numbers, short integers, or distances from the last
- [x] Images: files, raw pixels in every format, metafiles in metafiles to a depth of three; parts of them, on parallelograms
- [ ] Image attributes and effects (SerializableObject), StrokeFillPath
- [x] DrawString: wrapped, aligned both ways, margins, tracking, vertical; DrawDriverString with a place for each character
- [~] String formats: `&` is left out, but does not underline; no tab stops, no trimming with an ellipsis
- [x] World and page transforms, Save and Restore, containers with and without a transform, clips with every mode
- [-] SetTSGraphics, SetTSClip: made for remote desktops, never in a file

## WMF

- [x] Placeable or not; without a header the size is that of the window, or of what is drawn
- [x] An EMF that was put into comments is played instead
- [x] Every drawing record; objects in the first free slot, also those that cannot be read
- [x] Text in the code page of its font, one or two bytes a character; the Symbol character set
- [x] Bitmaps of either kind: device independent ones in all depths, device dependent ones of 1, 24 and 32 bits
- [x] The window is stretched to the picture's size, whatever the map mode
- [~] Viewport records are ignored, as every program does that shows a WMF at a size of its own
- [-] FloodFill, escapes for printers

## Bitmaps

- [x] BMP and DIB: 1 to 32 bits, RLE4 and RLE8, bit masks, alpha, OS/2 headers, top down, PNG and JPEG inside, offsets that are wrong
- [x] TIFF: strips and tiles, planes, either byte order, BigTIFF, orientation, the first page that is not a thumbnail
- [x] TIFF colors: black and white, gray, palette, RGB, CMYK, YCbCr with subsampling, Lab, alpha of both kinds; 1 to 16 bits, 32 bit
  integers and numbers with a fraction
- [x] TIFF compression: none, PackBits, LZW (also the old kind), deflate, CCITT RLE, G3 in one and two dimensions, G4, differences
- [~] JPEG in TIFF: strips are joined to one JPEG and tiles laid side by side without decoding them. CMYK comes out inverted in browsers
- [-] TIFF with JPEG 2000, WebP, LZMA, Zstandard, LogLuv, ThunderScan, or differences between fractions: not in documents
- [x] PCX: 1 to 8 bits, planes, palettes of 16 and 256 colors. TGA: palette, gray, 15 to 32 bits, runs, any corner first
- [x] EPS: the TIFF or WMF preview of a DOS EPS, the bitmap of an EPSI
- [-] EPS without a preview: that would take a PostScript interpreter
- [-] JPEG XR: nothing is shown. Office always keeps a PNG or JPEG of the same picture
- [-] HEIF and AVIF are passed on: some browsers show them
- [ ] StarView metafiles (`.svm`), the previews of objects in old OpenDocument files: nothing is shown

## PICT

- [x] Versions 1, 2 and extended 2 with its resolution
- [x] Lines, rectangles, round rectangles, ovals, arcs, polygons, regions: framed, painted, erased, filled, and the same again
- [x] Patterns of one bit and in color, colors of either kind, pen size, origin, clip regions
- [x] Text with fonts by name, styles, spacing; symbol fonts
- [x] BitsRect, PackBitsRect, DirectBitsRect and their forms with a region; QuickTime pictures
- [x] Modes of pens and patterns: copy, and OR and BIC, which leave the page between the dots; each also inverted
- [~] XOR is drawn as OR, and what inverts the page as black
- [-] Picture comments: PostScript, turned text (the shapes drawn for screens are shown), and the EMF+ that Office for the Mac adds

## Helpers

- [x] PNG: an encoder that takes the smallest layout; chunks, palette, transparency, 16 bits, interlaced; a decoder
- [x] JPEG: size, depth, components, Adobe's transform, whether CMYK is inverted, dpi, orientation

## Bounds

- [x] No picture larger than 2^26 pixels, 2^28 for all in a metafile, nor much larger than its data can fill
- [x] What short records can use again and again (paths, regions, text, metafiles inside) is drawn up to a million commands more than the
  file has bytes
- [x] A damaged record is left out, the rest is drawn

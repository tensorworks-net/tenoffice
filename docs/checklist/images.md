# Pictures (`core/image`)

What a picture is, without decoding it; and everything that browsers cannot show, turned into something they can: metafiles into a scene
([MS-EMF], [MS-EMFPLUS], [MS-WMF], PICT from *Inside Macintosh: Imaging With QuickDraw*, StarView from LibreOffice's reading of it), other
bitmaps into PNG.

`toDisplayable(media, fonts)` is the one door. It gives back the media itself, a converted one, a `Picture` (`{ width, height, scene, media }`,
in points; the media are the pictures inside of the drawing, under ids made of their content), or nothing. Each converter is loaded when
there is a picture for it, so a document without an EMF does not load the player. `sniff.ts` only reads headers, and imports nothing that
decodes.

Checked by the tests beside the code (`hostile.test.ts` damages a file of every kind in 150 ways), and by `test/images.corpus.ts`, which
compares with LibreOffice's rendering, lists the least alike and draws them side by side. Its references come from
`test/images.reference.ts`: pictures inside the corpus's documents, and the test files of other projects.

Where LibreOffice and Windows differ, Windows is followed, as far as the specifications tell. What shows most:

- Icons drawn with a mask and an XOR have a hole around them, not a black square
- Text stands where the spacing in the record puts it, with the letters as wide as they were, in whatever font there is
- Lines thinner than a pixel are as thin as the device can, not fainter. A WMF has no pixels: there it is those below 0.375 pt, and the
  others, such as the bars of fractions, are as wide on paper as they were made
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
- [x] Text in a path is drawn when the path is filled or stroked, and is a clip by its outlines if the fonts come from files. Without them
  the clip is left out
- [x] Clips: intersect, exclude, offset, regions with every mode, meta region
- [x] Regions: fill, frame, invert, paint
- [x] Text: ExtTextOut in both widths, PolyTextOut, SmallTextOut; alignment, current position, escapement, spacing for each character,
  characters that rise (ETO_PDY), opaque and clipped rectangles, justification, underline and strikeout, right to left, symbol fonts
- [x] Turned text where an axis points up: the letters stay upright, and the angle goes the other way (also in WMF)
- [x] The signs of formulas from the Equation Editor, MathType and Mathematica, which are letters in fonts of their own (MT Extra, Fences,
  Mathematica1 to 7): accents, brackets in every size, the pieces of tall ones. What a code means was read from equations that say it
  in Unicode as well. A code that is not known leaves a gap, not a box
- [x] Text by the numbers of its glyphs: the font's own table tells what they are if the font is here
- [~] Otherwise they are taken for those of Apple's usual order, which Microsoft's fonts have up to 2006. In later ones (Calibri, Cambria)
  they are left out, but for the brackets, roots and sums that Office draws in Cambria Math; these have their usual size
- [x] Text with both directions in one record, each part where the algorithm of Unicode puts it
- [~] Text turned glyph by glyph (orientation other than escapement) and vertical `@` fonts are drawn as lines of ordinary text
- [x] BitBlt, StretchBlt, MaskBlt, PlgBlt, StretchDIBits, SetDIBitsToDevice in bands, AlphaBlend, TransparentBlt
- [~] Raster operations are exact among pictures on the same place, and as if on white where they meet anything else
- [x] The XOR, black, XOR idiom for drawings cut to a shape
- [~] Pen modes (ROP2): the color they give on white
- [x] GradientFill: rectangles and triangles. Gradients drawn as bands (also in WMF and PICT) have no light lines between them
- [x] Palettes: create, select, set entries
- [x] SetPixel
- [-] ExtFloodFill: it would need to know what is there already
- [-] A PDF inside of an EMF, as Office for the Mac adds: all 75 such pictures of the corpus have ordinary records beside it, which are played. Only in a
  test file of LibreOffice these are a mere rectangle
- [-] SetLayout (mirrored devices): of 7300 EMF and WMF files 79 have it, and all of them say from left to right
- [-] Color profiles, color adjustment, OpenGL records, escapes, printer data

## EMF+

- [x] Files with both kinds of records: EMF+ is played, and EMF only where GetDC says so. All 634 such files in documents were drawn both
  ways. 571 are alike, and of the 45 that differ most EMF+ is the better one in 44, or as good.
  In the last its Chinese was already broken by the program that wrote it.
- [~] A WMF inside an EMF+ image can label its text as Latin despite using the original computer's code page.
  The two diagrams in tdf#145873 now show 慢异裂, － and 快. The alternative code page is taken from the System font
  only when the Unicode EMF copy agrees on every string in order. Without a matching recording the declared encoding stands.
- [x] EMF+ records that do not start right after the header are ignored, as by GDI+: they are of a part that was put in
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
- [-] Image effects (SerializableObject), StrokeFillPath: in no file of the corpus. Of the image attributes, the wrap mode only matters for
  what lies outside of the picture, and is ignored
- [x] DrawString: wrapped, aligned both ways, margins, tracking, vertical; DrawDriverString with a place for each character
- [~] String formats: `&` is left out, but does not underline; no tab stops, no trimming with an ellipsis
- [x] World and page transforms, Save and Restore, containers with and without a transform, clips with every mode
- [-] SetTSGraphics, SetTSClip: made for remote desktops, never in a file

## WMF

- [x] Placeable or not; without a header the size is that of the window, or of what is drawn
- [x] An EMF that was put into comments is played instead
- [x] Every drawing record; objects in the first free slot, also those that cannot be read
- [x] Long arrows of formulas, made of a head and shafts in the Symbol font: they are at one height
- [-] The arcs that MT Extra puts over letters are too wide: in three files, all made for tests
- [x] Text in the code page of its font, one or two bytes a character; the Symbol character set
- [x] Bitmaps of either kind: device independent ones in all depths, device dependent ones of 1, 24 and 32 bits
- [x] The window is stretched to the picture's size, whatever the map mode
- [~] Viewport records are ignored, as every program does that shows a WMF at a size of its own, but for those that make a part of it smaller: a picture in the picture
- [-] FloodFill, escapes for printers

## Bitmaps

- [x] BMP and DIB: 1 to 32 bits, RLE4 and RLE8, bit masks, alpha, OS/2 headers, top down, PNG and JPEG inside, offsets that are wrong
- [x] TIFF: strips and tiles, planes, either byte order, BigTIFF, orientation, the first page that is not a thumbnail
- [x] TIFF colors: black and white, gray, palette, RGB, CMYK, YCbCr with subsampling, Lab, alpha of both kinds; 1 to 16 bits, 32 bit
  integers and numbers with a fraction
- [x] TIFF compression: none, PackBits, LZW (also the old kind), deflate, CCITT RLE, G3 in one and two dimensions, G4, differences
- [x] JPEG in TIFF: strips are joined to one JPEG and tiles laid side by side without decoding them
- [-] CMYK as JPEG in TIFF: nothing is shown, for browsers would show a negative. In none of the documents
- [-] TIFF with JPEG 2000, WebP, LZMA, Zstandard, LogLuv, ThunderScan, or differences between fractions: not in documents
- [x] PCX: 1 to 8 bits, planes, palettes of 16 and 256 colors. TGA: palette, gray, 15 to 32 bits, runs, any corner first
- [x] EPS: the TIFF or WMF preview of a DOS EPS, the bitmap of an EPSI
- [-] EPS without a preview: that would take a PostScript interpreter
- [x] JPEG XR, read and written (`core/image/jxr/`): in documents these are the originals of pictures with an artistic effect. All 33 different ones of the corpus come out as from the reference decoder, ten of
  them, in the first version of the format, to 1 of 255; so do 70 files of the reference encoder in its modes, and it reads ours
- [~] JPEG XR in CMYK, with 5, 6 or 10 bits to a color, as RGBE, or in 32 bits: written after the standard, without a file to try it on
- [-] HEIF and AVIF are passed on: some browsers show them

## StarView metafiles (`.svm`)

The previews of objects and charts in old OpenDocument files: 2800 in the corpus, one in eight no more than a bitmap.

- [x] Header, map modes with their units, origins and scales, also relative ones; push and pop of any part of the state
- [x] Points, lines with widths, dashes, joins and caps, rectangles, round ones, ellipses, arcs, pies, chords, polygons with curves
- [x] Text with its spacing, stretched, turned, aligned, underlined, in Unicode or the code page of its font; fonts as wide as they were
- [x] Bitmaps in every record, with a mask or alpha, packed or not; parts of them
- [x] Gradients of every style with border, offset, angle and steps; hatches; transparency, even or as a gradient (its mean)
- [x] Clips: rectangles, regions, moved ones; raster operations: XOR and invert, as in the other metafiles
- [x] EPS with its preview, and files inside of files
- [-] Masks painted in a color, wallpaper, text wrapped in a rectangle, text lines on their own: in no file
- [-] The first format (SVGDI) of StarOffice 3 and 4: in no file

## PICT

- [x] Versions 1, 2 and extended 2 with its resolution
- [x] Lines, rectangles, round rectangles, ovals, arcs, polygons, regions: framed, painted, erased, filled, and the same again
- [x] Patterns of one bit and in color, colors of either kind, pen size, origin, clip regions
- [x] Text with fonts by name, styles, spacing; symbol fonts
- [x] BitsRect, PackBitsRect, DirectBitsRect and their forms with a region; QuickTime pictures
- [x] Modes of pens and patterns: copy, and OR and BIC, which leave the page between the dots; each also inverted
- [~] XOR is drawn as OR, and what inverts the page as black
- [-] Picture comments: PostScript, turned text (the shapes drawn for screens are shown), and the EMF+ that Office for the Mac adds.
  It has everything but the text, which is what would gain from it

## Helpers

- [x] PNG: an encoder that takes the smallest layout; chunks, palette, transparency, 16 bits, interlaced; a decoder
- [x] JPEG: size, depth, components, Adobe's transform, whether CMYK is inverted, dpi, orientation
- [x] CMYK JPEG that stands in a document: all 44 in the corpus have Adobe's marker, 35 are YCCK and 9 plain. The plain ones and four of the
  others were looked at in Chromium, Firefox, canvases and our PDF: none is a negative, only the shades differ
- [x] JPEGs that say both JFIF and "RGB": programs go by the first, readers of PDF by the second, so our PDF leaves the second out

## Speed

- [x] Players, the TIFF decoder and the PNG encoder work in slices of 30 ms (`slices.ts`), with a turn for the page in between
- [x] The browser compresses large pictures (`CompressionStream`). A picture that is drawn again and again is compressed once
- [x] Measured on the nine largest files of each kind in the corpus (EMF, WMF, SVM, TIFF, PICT, up to 20 MB): 0.1 to 1.3 seconds, and most
  hold the page up for no more than 30 to 60 ms at a time, the worst for 0.1
- [~] One bitmap in a metafile is decoded at a stretch, about 10 ms for a million pixels, so only those of more than 5 million are noticed.
  The one extreme in the corpus, an EMF of 136 MB with a scan of 22 million pixels in three layers, takes 5 to 8 seconds and stops the page for 1 to 2
- [~] A metafile inside of an EMF+ is played at a stretch, 0.2 seconds for the largest

## Bounds

- [x] No picture larger than 2^26 pixels, 2^28 for all in a metafile, nor much larger than its data can fill
- [x] What short records can use again and again (paths, regions, text, metafiles inside) is drawn up to a million commands more than the
  file has bytes
- [x] A damaged record is left out, the rest is drawn

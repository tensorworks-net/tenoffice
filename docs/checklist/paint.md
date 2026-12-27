# Drawing scenes

What `core/paint/scene.ts` can say, and what each backend makes of it. How we know: `./dev long node tools/gallery.ts` draws scenes that have
all of it (`test/scenes.ts`) on the canvas, as SVG in Chromium and as PDF in Poppler and MuPDF, checks the PDF with `qpdf`, and measures how
alike they are; `test/viewer.browser.ts` does the canvas in a browser, `test/browsers.browser.ts` compares Firefox and WebKit with Chromium, scenes
and first pages of documents; `test/pdf.corpus.ts` does the PDFs of real documents with all their options in qpdf, Poppler, pdf.js and veraPDF;
`test/print.browser.ts` prints them in browsers, and `test/pictures.browser.ts` opens SVG pictures in browsers that have none of the fonts.

| | Canvas | SVG | PDF |
| --- | --- | --- | --- |
| **Text** as wide as it was laid out | [x] | [x] `textLength` | [x] |
| letter and word spacing | [x] letter by letter where the canvas has no `letterSpacing` | [x] | [x] |
| horizontal scale | [x] | [x] | [x] |
| right to left | [x] | [x] | [x] |
| OpenType features | [~] small capitals, kerning and ligatures on or off: canvas cannot be asked for others | [x] | [~] what the font has. Small capitals are not made up from capitals, as browsers do |
| language | [~] browsers with `lang` on their canvas | [x] | [x] |
| characters the font lacks | [x] the browser's choice | [x] the viewer's choice | [x] with fonts from files |
| letters the font has only in parts, such as ặ | [x] | [x] | [x] |
| bold or italic the family lacks | [x] | [x] | [x] |
| emoji in color | [x] | [x] | [~] as a picture, with the text over it unseen. Needs a canvas, as shadows do |
| filled with a gradient or pattern, outlined | [x] | [x] | [x] |
| not seen, but found and selected | [-] nothing to draw | [x] | [x] |
| **Paths**: lines, both curves, both fill rules | [x] | [x] | [x] |
| strokes: caps, joins, miter limit, dashes, hairlines | [x] | [x] | [x] |
| for the screen (`crisp`): no line thinner than a pixel, borders on whole ones | [x] lines in all directions, also squashed ones, in groups made smaller, layers and hatches; dashes grow with them and lie on pixels if they are straight. Outlines of letters keep their width. Not for thumbnails: PowerPoint has had true widths in them since 2013 (13 files of version 16: 0.875 like theirs with true widths, 0.794 with whole pixels), so `showPage` leaves it out below half a pixel per point | [-] the viewer's affair | [-] the viewer's affair |
| **Linear and radial gradients**, transformed, with alpha | [x] | [x] | [x] alpha as a soft mask |
| box gradients | [x] | [x] | [x] a function-based shading |
| tile patterns, transformed | [x] | [x] | [x] |
| **Pictures**, cropped, cropped outwards, transparent | [x] | [x] | [x] |
| grayscale, threshold, duotone, brightness and contrast | [x] | [x] | [x] |
| one color changed for another | [x] | [~] no filter can pick out one color: `toSvg` leaves it, pictures and printing have the picture changed beforehand | [x] |
| enlarged without smoothing | [x] | [x] | [-] the viewer's affair |
| pictures that are drawings (metafiles) | [x] | [x] | [x] stays a drawing, unless filtered |
| **Groups**: transform, clip, opacity as a whole | [x] a layer only when needed | [x] | [x] |
| shadow, also skewed; glow; reflection | [x] | [x] the group itself goes through no filter, so its letters stay letters when it is printed | [~] as a picture behind the group. Drawn on an `OffscreenCanvas` if there is one, else on what `createCanvas` gives; without either left out, and `onWarning` says so |
| inner shadow, blur, soft edge | [x] | [x] | [~] the group is a picture, with its text over it unseen. Left out without a canvas, as shadows are |
| links | [-] the application finds them in the scene | [x] | [x] |
| tags | [-] | [~] alternative text | [x] |
| Skips what is out of sight | [x] also of shadows, glows and blurs | [-] all of a page is wanted | [-] all of a page is wanted |

## Pictures (`images.ts`)

- [x] What browsers decode: PNG, JPEG, GIF, WebP, AVIF, SVG
- [x] What they do not, by `core/image/displayable.ts` (see `images.md` for how well): converted when one is met
- [x] Color profiles (ICC) in JPEG and PNG count on every backend. Of twelve presentations that show a picture with one that is not sRGB and
  have PowerPoint's own thumbnail, ten are nearer to that with the profile: all six from Windows, four of the other six, which are
  or seem to be from a Mac. LibreOffice ignores profiles
- [x] Notes on orientation (EXIF) and on gamma (`gAMA`, `cHRM`, `cICP`) are ignored, for Office shows what is stored
- [ ] The profile of a TIFF is lost when it is converted
- [x] A PNG whose last bytes are missing gets them: WebKit shows nothing of it otherwise
- [x] Decoded once: the same media gives the same picture for as long as it is there, up to 256 MB of them
- [x] The code for all of this is loaded with the first picture
- [x] Or not decoded at all (`later`), where only few of them have to be, one after the other: for PDF

## Painting again (`memory.ts`)

An application paints on every keystroke, with mostly the same objects in the scene.

- [x] Groups that need a layer (effects, opacity, blending), tiles, box gradients, recolored pictures, drawings, large pictures
  and gradients, and masked text are kept as canvases, with the object they show, the scale and the pictures on them. Up to 128 MB, the
  longest unused go first
- [x] They fit again after a move by whole pixels
- [x] A picture that fills a shape once is drawn without a canvas for its tile
- [x] Where a page takes long to draw (over 5 ms), all in it that stays the same from one picture to the next is drawn once, on canvases of
  its own below and above what changes (`paintNext`, which `showPage` uses): of 2,000 shapes one is dragged at the cost of one. So it is inside a
  group of which a part changes, such as a table in one cell of which somebody writes
- [x] What is moved as one, a thousand shapes say, is drawn once too, and that canvas is moved. It goes by whole pixels, so on the way it is up to half of one beside its place; the first
  time that the same is painted again all is drawn as if anew (`still.ts`)
- [x] A path of thousands of separate parts, as of a hatch or many strokes, is given to Chromium in pieces: what it does at the end of each part takes longer the more there were before
- [x] An object that layout makes anew counts as the one before at its place if it looks the same (`paintNext`)
- [x] What is painted again wherever it goes (`GroupItem.isLasting`), as the tiles of a sheet that is scrolled, has a picture of its own, if there is
  enough on it (`canvas/lasting.ts`). None is made of what flies past
- [~] But not for `paintScene`, which knows of no picture before: there its shadows and blurs are worked out again

## PDF (ISO 32000-1)

- [x] Object streams and cross-reference stream (7.5.7, 7.5.8), deflated streams. The same pages give the same file
- [x] TrueType and CFF fonts embedded as Type 0 fonts with only the glyphs that are used (9.7, 9.9), if `fonts` come from files
- [x] ToUnicode maps in which each character has its own text and none is without (9.10.3). Where several glyphs stand for some letters
  together, as a letter and its accent, the font in the file gets one glyph for them, for no reader gets along with anything else.
  Tried with Poppler, MuPDF, PDFium and pdf.js
- [x] Right-to-left text can be selected and copied in the right order in all four
- [~] MuPDF loses an accented letter at the very end of a fully vocalized line
- [x] Words stay apart: blanks at the ends of lines, tabs and gaps are there as text that is not seen
- [~] A hyphen at the end of a line stays one when copied. A soft hyphen in its place (as 14.8.2.2.3 has it) is worse in three of four readers
- [x] The letters of fonts that may not be embedded, or are too damaged to be, are drawn as paths, with unseen text over them
- [x] The 14 standard fonts, for Windows-1252 only, where there are no font files (9.6.2)
- [x] JPEG as it is, also CMYK; the same picture once, under however many names a document has it; color profiles (8.6.5.5), each once; PNG without decoding where PDF can read it; alpha as a soft mask (11.6.5.3)
- [x] Links to addresses and named destinations (12.3.2.3, 12.5.6.5), also in the structure tree
- [x] Outline (12.3.3): what `outline` says, or else the headings, one level in the other; or none
- [x] Some of the pages (`range`: `1-3, 5, 8-`)
- [x] Pictures made smaller to a density and a quality (`pictures`), as large as each is shown where it is largest; as JPEG where that is much smaller
- [x] Encryption with a password to open it and one for the permissions (AES-256, revision 6; 7.6). qpdf, Poppler and pdf.js open it, and find the
  permissions that were given
- [x] Fields to be filled in (`forms`; 12.7): text, lists, combo boxes, boxes to tick, with the look that they have on the page. From content controls and
  form fields of Word, and from the controls, linked cells and boxes in cells of sheets. pdf.js fills them in, and Poppler shows what it wrote
- [-] Buttons, pictures to be chosen, calculated fields, signatures. Slides have no fields but ActiveX, which nobody can run
- [x] Comments as notes to be opened (12.5.6.4), with their author, date and answers, on the words, cell or place that they are about
- [x] Files inside of it (7.11.4), with what they are to the document (14.13): so PDF/A-3 with the original
- [x] What the reader shows first (`view`; 12.2, 7.7.2): page, zoom, pages side by side, a panel, without its tools, over the whole screen
- [x] A document without any page gives an empty one, for readers take a PDF that has none for damaged
- [x] Information dictionary and XMP metadata (14.3)
- [x] Tagged content: structure tree, alternative text, artifacts, elements that go on on the next page or in the next column (14.7, 14.8)
- [x] Pages that say themselves what is on them (`Page.access`: Word and slides, with `access` in the environment) are tagged by that: in the
  order of reading, with lists in lists, their labels and bodies, heads of tables only where there is something in them, and descriptions
  made for charts and diagrams that have none
- [x] Tables with the scope of their heads and what their cells span (14.8.5.7), also those of printed sheets
- [~] Without that an item of a list is a paragraph that begins with its number or bullet
- [x] The language of the document and of what is in another (14.9.2); the title in the window's title bar
- [x] PDF/A-2 and, with files inside, PDF/A-3, levels a, b and u (`archive`; ISO 19005-2 and -3). It needs `fonts` from files.
  veraPDF passes level 3a for the first five pages of all 537 documents tried (96 of them have comments in their names and 84 controls;
  some may be in two of the samples)
- [~] PDF/UA-1 (`accessible`; ISO 14289-1): levels of headings are made regular, rows equally long, notes and fields are in the tree.
  veraPDF passes 461 of the same 537 documents. The other 76 have pictures that nobody has described
  What only a person can say is told to `onWarning`, with the pages: pictures without a description, no language, no title. Then the file
  does not claim to be PDF/UA. Whether descriptions, order and headings are good ones nobody has checked by hand

How long it takes, on a busy server: 438 pages of text with headings in 5 s, 1.1 MB, with one part of each font in the file, and 200 MB of memory for it. 200 slides with
a photo of two million pixels on each in 1 s, 18 MB, with 80 MB for it, for photos are not decoded; the same photo under 200 names is there once
(0.2 MB). Making the photos smaller takes 0.1 s for each, one after the other.

## Printing (`print/`)

`print(document, options)` opens the browser's dialog, `printPages` does it with pages, and `printable` gives the HTML.

- [x] SVG pages with `@page` rules in a frame that nobody sees, rather than a PDF in one: Firefox lets no page print a PDF in a frame, and
  whether Safari shows it at all is up to its settings
- [x] Nothing of the browser's around it: no margins, date or address
- [x] The fonts come along, only the glyphs that are needed, so what is printed has the same letters as the canvas
- [x] Afterwards the frame, the addresses of the pictures and the title are as before
- [x] Chromium: each sheet as large as its page, also of several sizes and turned. Beside our PDF, 19 documents of
  all applications differ in at most 0.4 % of a page, but for one with 1.1 %, along its edges, where nobody can see it
- [~] Firefox: the sheets have the size of the paper that is chosen, and pages of another size are made smaller to fit, or turned
- [~] Safari has one size of paper for all, so pages that lie among standing ones are turned. Tried with WebKitGTK, which is Safari's engine but not its
  dialog; and nobody has tried an iPhone
- [~] What goes through a filter (shadows, blurs) is printed as pixels, everything else as lines and letters
- [~] All pages are in the frame at once, not in parts. 438 pages of text were 5.3 MB of HTML, made in 1.4 s; Chromium laid them out in 1.3 s and wrote its PDF in 6.3 s
- [ ] How much memory that takes nobody has measured, nor what hundreds of pages with large pictures do
- [ ] Long documents beside our PDF: the longest of the 19 had 6 pages, and `test/print.browser.ts` compares the pictures of the first four pages only (of all
  pages the sizes and the letters). `meta.json` of each document in `~/tenoffice/reference` says how many pages it has, to choose some of 100 and more

## Pictures of pages and drawings (`picture/`)

`picture(document, options)` makes one of a page or of drawings by their ids; `pictureOf` does it with a page, `only` takes some items out of one.

- [x] PNG, JPEG and SVG everywhere; WebP where the canvas can write it (not in Safari)
- [x] As wide or high as wanted, or at a density, which is noted in PNG and JPEG; with paper of any color, or none
- [x] SVG with its fonts inside, as many glyphs as it needs, or with its letters as shapes, or with only the names of the fonts.
  In Chromium, Firefox and WebKit without any of the fonts the first pages of 30 documents and 7 scenes differ from our PNG in 0.2 % of their
  area on average, with fonts and with shapes. The one above 2 % has borders thinner than a pixel, which are a whole pixel in a PNG as on the screen
- [~] Small capitals that a font does not have are drawn by the browser, but are left as small letters where they are shapes
- [x] Emoji are pictures in both, for their fonts are large and not known to all programs
- [x] PNG and JPEG exports larger than a canvas are assembled in tiles in both directions. A 20,000-pixel-wide
  PNG keeps the pixels on both sides of a tile boundary in Chromium, Firefox and WebKit. WebP needs a single canvas.

## On the screen: how it feels

`showPage` gives each visible page a canvas on the main thread. `paintNext` keeps what stays the same.
At high zoom, `scaleWithin` in `canvas/layer.ts` limits the backing store to 16,777,216 pixels, or 64 MiB of RGBA,
with at most 16,384 pixels on each side. A page shown larger than that loses sharpness.

- [ ] A measure for all applications: the 20 heaviest documents of each kind (full of text, large pictures, maps, EMF, gradients, shadows, transparency, 200
  shapes), scrolled with the wheel and by touch, zoomed from 50 to 400 % and back, in Chromium with the processor slowed 4 times, in Firefox and in
  WebKit: the longest frame, frames missed, how long blank or blurred paper shows, memory. For sheets there is `test/scroll.browser.ts`, for
  shows `test/show.browser.ts`, for slides in the editor `test/slides-speed.browser.ts`; for scrolling and zooming pages of Word there is none
- [ ] What it takes: tiles painted ahead, a coarse picture at once and the sharp one after it, painting in a worker with `OffscreenCanvas` where there is one,
  layers for what changes (caret, selection) and what does not, pictures decoded once at the size they are shown
- [~] In a 390 × 844 browser window with device scale 3, Letter and A4 at scale 4 and long pages turned both ways
  stayed within both limits and showed their contents in all three browsers. Each repainted the latest page after clearing
  the canvas and simulating `contextrestored`. Real memory pressure and iOS hardware remain untested.
- [~] From a key to the pixels in less than 16 ms on a slowed processor, at most half of it for painting.
  `test/typing.browser.ts "long, middle" --keys 30 --slow 4` measures page 488 of 976 in Chromium. On server2
  the first median was 47 ms at fourfold slowdown and 13 ms at normal speed. After reusing section counts and starting
  background layout after the visible pages, the medians were 35 and 8 ms. Server load affects these times.
- [ ] Looks: letters as sharp as the browser's own at 100, 110, 125 and 150 %; hairlines and borders of cells that neither blur nor vanish; a dark mode for
  pages as an option (colors turned as Word does, pictures left alone)

## Browsers

Chromium, Firefox and WebKit as Playwright has them; iPhones and Safari on a Mac only by what is documented of them.

- [x] WebKit: the first pages of 30 documents of all applications differ from Chromium's in 0.2 % of their area at most; 57 of 60 documents
  were opened, shown and typed in without anything wrong (`test/app.browser.ts`)
- [x] Firefox: seven scenes and the first pages of 27 documents of all applications are like Chromium's; 59 of 60 documents were opened, shown and
  typed in as they should be, two of them only at the second try, with the machine less busy. One large workbook took longer than
  the time limit, and two presentations had no text to type in

- [x] Canvas `filter`, which WebKit has not got: shadows go without it, a blur makes the picture small and large again
- [x] No canvas has more than 16 million pixels or is longer than 16,384, for iPhones leave larger ones empty: it is drawn smaller and enlarged
- [~] `imageSmoothingQuality`, which Firefox has not got: pictures that are made much smaller are a little coarser there
- [-] Collections of fonts (`.ttc`), which Firefox does not take from a page: the viewer gives it the first font of them

# Drawing scenes

What `core/paint/scene.ts` can say, and what each backend makes of it. How we know: `./dev long node tools/gallery.ts` draws scenes that have
all of it (`test/scenes.ts`) on the canvas, as SVG in Chromium and as PDF in Poppler and MuPDF, checks the PDF with `qpdf`, and measures how
alike they are; `test/viewer.browser.ts` does the canvas in a browser, `test/browsers.browser.ts` compares Firefox and WebKit with Chromium, scenes
and first pages of documents; `test/pdf.corpus.ts` does the PDFs of real documents.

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
| one color changed for another | [x] | [-] no filter can pick out one color; it stays | [x] |
| enlarged without smoothing | [x] | [x] | [-] the viewer's affair |
| pictures that are drawings (metafiles) | [x] | [x] | [x] stays a drawing, unless filtered |
| **Groups**: transform, clip, opacity as a whole | [x] a layer only when needed | [x] | [x] |
| shadow, also skewed; glow; reflection | [x] | [x] | [~] as a picture behind the group. Drawn on an `OffscreenCanvas` if there is one, else on what `createCanvas` gives; without either left out, and `onWarning` says so |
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
- [x] An object that layout makes anew counts as the one before at its place if it looks the same (`paintNext`)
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
- [x] JPEG as it is, also CMYK; color profiles (8.6.5.5), each once; PNG without decoding where PDF can read it; alpha as a soft mask (11.6.5.3)
- [x] Links to addresses and named destinations (12.3.2.3, 12.5.6.5), also in the structure tree
- [x] Outline (12.3.3): what `outline` says, or else the headings, one level in the other
- [x] Information dictionary and XMP metadata (14.3)
- [x] Tagged content: structure tree, alternative text, artifacts, elements that go on on the next page or in the next column (14.7, 14.8)
- [x] Pages that say themselves what is on them (`Page.access`: Word and slides, with `access` in the environment) are tagged by that: in the
  order of reading, with lists in lists, their labels and bodies, heads of tables only where there is something in them, and descriptions
  made for charts and diagrams that have none
- [x] Tables with the scope of their heads and what their cells span (14.8.5.7), also those of printed sheets
- [~] Without that an item of a list is a paragraph that begins with its number or bullet
- [x] The language of the document and of what is in another (14.9.2); the title in the window's title bar
- [x] PDF/A-2, levels a, b and u (`archive`; ISO 19005-2). It needs `fonts` from files. veraPDF passes level a for the first five pages
  of each of 118 documents, some 40 of every application, and, tagged by what the pages say, for 163 of 164 of Word and slides. The one
  that failed had letters which only its font knows; level a now says of these that nobody knows their meaning (`ActualText`)
- [~] PDF/UA-1: what veraPDF finds missing in 164 documents of Word and slides is the claim itself and what the documents lack: descriptions of
  pictures (35 documents), the language (31), a level of headings that is left out (10), and in one a table whose rows are not equally long. Nobody has checked by hand what a program cannot, so there is no claim
- [-] Encryption, signatures, forms: nothing asks for them yet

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

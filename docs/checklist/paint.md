# Drawing scenes

What `core/paint/scene.ts` can say, and what each backend makes of it. How we know: `./dev long node tools/gallery.ts` draws scenes that have
all of it (`test/scenes.ts`) on the canvas, as SVG in Chromium and as PDF in Poppler and MuPDF, checks the PDF with `qpdf`, and measures how
alike they are; `test/viewer.browser.ts` does the canvas in Chromium; `test/pdf.corpus.ts` the PDFs of real documents.

| | Canvas | SVG | PDF |
| --- | --- | --- | --- |
| **Text** as wide as it was laid out | [x] | [x] `textLength` | [x] |
| letter and word spacing | [x] letter by letter where the canvas has no `letterSpacing` | [x] | [x] |
| horizontal scale | [x] | [x] | [x] |
| right to left | [x] | [x] | [x] |
| OpenType features | [~] small capitals, kerning and ligatures on or off: canvas cannot be asked for others | [x] | [~] what the font has. Small capitals are not made up from capitals, as browsers do |
| language | [~] browsers with `lang` on their canvas | [x] | [x] |
| characters the font lacks | [x] the browser's choice | [x] the viewer's choice | [x] with fonts from files |
| bold or italic the family lacks | [x] | [x] | [x] |
| emoji in color | [x] | [x] | [~] as a picture, with the text over it unseen. Needs `createCanvas` |
| filled with a gradient or pattern, outlined | [x] | [x] | [x] |
| not seen, but found and selected | [-] nothing to draw | [x] | [x] |
| **Paths**: lines, both curves, both fill rules | [x] | [x] | [x] |
| strokes: caps, joins, miter limit, dashes, hairlines | [x] | [x] | [x] |
| borders on whole pixels (`crisp`) | [x] straight ones that are not turned | [-] the viewer's affair | [-] the viewer's affair |
| **Linear and radial gradients**, transformed, with alpha | [x] | [x] | [x] alpha as a soft mask |
| box gradients | [x] | [x] | [x] a function-based shading |
| tile patterns, transformed | [x] | [x] | [x] |
| **Pictures**, cropped, cropped outwards, transparent | [x] | [x] | [x] |
| grayscale, threshold, duotone, brightness and contrast | [x] | [x] | [x] |
| one color changed for another | [x] | [-] no filter can pick out one color; it stays | [x] |
| enlarged without smoothing | [x] | [x] | [-] the viewer's affair |
| pictures that are drawings (metafiles) | [x] | [x] | [x] stays a drawing, unless filtered |
| **Groups**: transform, clip, opacity as a whole | [x] a layer only when needed | [x] | [x] |
| shadow, also skewed; glow; reflection | [x] | [x] | [~] as a picture behind the group. Left out without `createCanvas` |
| inner shadow, blur, soft edge | [x] | [x] | [~] the group is a picture, with its text over it unseen. Left out without `createCanvas` |
| links | [-] the application finds them in the scene | [x] | [x] |
| tags | [-] | [~] alternative text | [x] |
| Skips what is out of sight | [x] | [-] all of a page is wanted | [-] all of a page is wanted |

## Pictures (`images.ts`)

- [x] What browsers decode: PNG, JPEG, GIF, WebP, AVIF, SVG
- [x] What they do not, by `core/image/displayable.ts` (see `images.md` for how well): converted when one is met
- [x] Notes on orientation (EXIF) and on colors (ICC profiles, gamma) in JPEG and PNG are ignored on every backend, for the
  applications show what is stored. A CMYK JPEG keeps its profile
- [x] Decoded once: the same media gives the same picture for as long as it is there, up to 256 MB of them
- [x] The code for all of this is loaded with the first picture

## Painting again (`memory.ts`)

An application paints on every keystroke, with mostly the same objects in the scene.

- [x] Groups that need a layer (effects, opacity, blending), tiles, box gradients, recolored pictures, drawings, large pictures
  and gradients, and masked text are kept as canvases, with the object they show, the scale and the pictures on them. Up to 128 MB, the
  longest unused go first
- [x] They fit again after a move by whole pixels
- [x] A picture that fills a shape once is drawn without a canvas for its tile
- [~] An object that layout makes anew for every painting is drawn anew, however alike it is

## PDF (ISO 32000-1)

- [x] Object streams and cross-reference stream (7.5.7, 7.5.8), deflated streams. The same pages give the same file
- [x] TrueType and CFF fonts embedded as Type 0 fonts with only the glyphs that are used (9.7, 9.9), if `fonts` come from files
- [x] ToUnicode maps, and ActualText where glyphs do not stand for their letters one by one (9.10, 14.9.4)
- [x] The 14 standard fonts, for Windows-1252 only, where there are no font files or the font does not allow embedding (9.6.2)
- [x] JPEG as it is, also CMYK; PNG without decoding where PDF can read it; alpha as a soft mask (11.6.5.3)
- [x] Links to addresses and named destinations (12.3.2.3, 12.5.6.5), outline (12.3.3)
- [x] Information dictionary and XMP metadata (14.3)
- [x] Tagged content: structure tree, alternative text, artifacts, elements that go on on the next page (14.7, 14.8)
- [ ] Table headers' scope and spans in the structure tree (14.8.5.7): a scene does not say them
- [-] Encryption, signatures, forms, PDF/A and PDF/UA conformance: nothing asks for them yet
- [-] ICC profiles: colors are written as device RGB, as LibreOffice does; the canvas shows them so as well

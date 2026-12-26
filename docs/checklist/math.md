# Equations (`core/math`)

ECMA-376 part 1, 22.1 (Office Math, OMML), with what Microsoft says it does otherwise ([MS-OI29500] 2.1.1643 to 2.1.1716); UnicodeMath, LaTeX, MathML and
MTEF for exchange. Documents keep an equation as OMML; `omml.ts` reads it to a model for layout and editing, and writes it back.

Checked by the tests beside the code; by `test/math.corpus.ts`, which reads, writes, lays out, says as text and reads again every equation of the corpus; against
eleven PDFs made by Word of 237 equations; and by eye beside LibreOffice's pages. Where Word and TeX differ, Word is followed.

In 204 of those 237 the letters are where Word has them, within a fortieth of the font's size. The other 33 could not be compared letter by letter: glyphs in the PDF
without a readable code, long lines, and settings of the document that the comparison did not pass on. Those are not measured.

Cambria Math itself was not at hand: the measures of Word's PDFs were taken over, but its shapes were not. STIX Two Math stands in for it here.

## Model (`model.ts`, `omml.ts`, `look.ts`, `settings.ts`)

- [x] Every structure: fractions of four kinds, roots, sums and integrals, scripts on either side, brackets with several parts, matrices, equation arrays, accents, bars,
  boxes, frames with strikes, functions, limits, characters over and under groups, phantoms
- [x] Runs: script, style, words (`nor`), literal, breaks and alignment; breaks and tabs in them; color, size, font, underline and more from `w:rPr` and `a:rPr`
- [x] What is not known is kept in its place: properties, elements, bookmarks, content controls around parts
- [x] Tracked changes around parts, inside of runs (as Word writes them), and on structures
- [~] Runs that look alike are joined, and empty ones are dropped. `on`, `off`, `true` are written as 1 and 0
- [x] Settings of the document (`m:mathPr`): font, margins, justification, breaking, limits, small fractions
- [-] `interSp`, `intraSp`, `preSp`, `postSp`: kept in the document, and without effect, as in Word

## Layout (`layout.ts`, `layout/`)

- [x] Styles as in TeX: display, text, script, script of script; cramped; `argSz`
- [x] The font's MATH table: constants, italic corrections, places for accents, kerning of scripts in corners, larger forms and parts for signs that grow, forms for
  scripts, letters without their dot under an accent
- [x] Fonts without that table, and without a file (in a browser, by what it measures): estimated
- [x] Letters of mathematics: all alphabets of U+1D400 and those before them; signs that have no bold form are set in the bold font
- [x] Room between by class of character, as Word has it; signs of numbers; decimal points; words with their own spaces
- [x] Glyphs without a character are drawn as shapes, with their character under them for searching and copying. Canvas, SVG and PDF
- [x] Lines of their own: left, right, centered, centered as a group; broken before operators (or after, or repeated) and indented; breaks by hand under an operator;
  alignment marks
- [x] In a line of text: broken after operators, where the line needs it
- [x] From right to left where the letters are Arabic or Hebrew, with brackets, roots and arrows turned over
- [~] Arabic letters are joined within a run, but there are no stretched or looped forms (`rtlm` is not used)
- [x] Hidden parts, and tracked changes as the document is shown: marked, accepted, or as before
- [~] Lines under letters are drawn for each row by itself, so those of a script are higher than those of its base
- [ ] Shadow, outline, glow and other effects of letters (`w14:`)
- [x] Numbers of equations at the margin (`#`), in an array that fills the line, which is how Word saves them

## Editing (`caret.ts`, `edit/`)

- [x] Places for the caret, from a point and to a rectangle; selections; arrow keys through all parts, up and down between them; from right to left too
- [x] Typing as in Word: `x^2`, `a/b`, `\alpha`, `\sqrt(x)` build themselves with a space or an operator
- [x] Structures inserted around what is selected, changed and removed; Backspace selects a structure first
- [x] Rows and columns of matrices, rows of arrays, alignment of columns
- [x] Style, script, color and size of letters and of structures
- [x] Between built and linear form
- [x] Commands give ops and a selection as `docs/architecture.md` has it; `in-text.ts` finds places, carets and selections in a paragraph that is laid out
- [x] Tracked changes, as Word has them in files: letters and structures that go stay and are marked, new ones are signed (`tracking`), and `word/edit` lists, accepts and
  rejects them (`revisions.ts`)
- [-] How letters look is not recorded: Word does not either
- [x] Written where they stand in a text of Word, on a slide, in a shape or in a cell of a table (`insert.ts`, `writing.ts`): Alt+=, signs and structures built as one types, the caret in and
  out at either end, a selection within, deleting, undo in steps. A point or comma between digits builds nothing: `10/9.81 ` is one fraction
- [x] On a sheet with only cells selected the command makes a box at the active cell; the keys do not, for there Alt+= is for sums. In a cell itself there are none, as in Excel
- [ ] A selection does not go from the text of the document into part of an equation: the equation is in it as a whole, as in Word

## Text

- [x] UnicodeMath, read and written (`linear/`): as one types it, or `exact`, so that reading it gives the same equation
- [~] Of the corpus' 1271 equations 67 are read otherwise from it, 14 if it is `exact`. In those looked at: spaces before an operator, brackets that nothing closes, functions
  with bold names, linear text that was never built up
- [x] LaTeX, read and written (`latex/`): what amsmath, amssymb and mathtools have for all of the above; environments; `\left … \right`; some 500 names
- [~] 134 of them are read otherwise from their LaTeX. In those looked at: a hyphen comes back as a minus sign, spaces, functions with bold names
- [ ] Macros (`\newcommand`), other packages, text in tables
- [x] MathML, read and written (`mathml`): presentation elements, as ODF and HTML have them
- [ ] Content MathML
- [x] Objects of the Equation Editor and MathType (`mtef/`; versions 2, 3 and 5 of their format) are read as equations with `readEquationObject`: all 1587 of the corpus
  that hold something. Checked beside the pictures of some 60 of them, one document of which has nearly every template there is
- [~] Of those objects: sizes, colors, places moved by hand, stops for tabs and the lines in matrices are lost. Written they are not; documents keep the objects
  until somebody replaces them
- [x] Spoken (`speech`), in English, with a table of words for other languages
- [x] In scenes, and so in PDF and SVG, an equation is a formula with its text in UnicodeMath, or what one says instead

## In documents

- [x] Loaded only for documents that have an equation (`core/drawing/paint/load.ts`): `Painters.equations`. Without it there are the letters
- [x] Word: in lines, displayed, neighbors as one, over pages. [~] That a paragraph of nothing but displayed equations has no indent of its first line is assumed
- [x] Text of shapes, on slides, on sheets and in Word; in columns, shrunk to fit
- [x] OpenDocument text, sheets and slides: objects with MathML are read as equations and written so, with StarMath beside it, which
  LibreOffice edits (`core/odf/formulas.ts`, `starmath/`). Bold and italic of a whole style are read. Checked in LibreOffice
- [ ] StarMath read, where an object has nothing else
- [~] There, colors and sizes inside of an equation are lost, and its size on the page is estimated when written
- [x] Plain text of Word documents has equations in UnicodeMath, HTML in MathML
- [~] Text of `.ppt` files has only their letters

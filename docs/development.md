# Development

The sources are here; everything heavy happens on a build server through `./dev`, which first brings its copy of the
tree up to date. Nothing is installed or built locally.

```
./dev check src/word            type errors in these paths (without paths: everything). Says so if there are none
./dev test src/word             tests in these paths
./dev test -t 'joins cells'     tests by name
./dev node tools/<script>.ts    runs a script there
./dev help
```

Node, Vitest and Bun run the TypeScript sources as they are, so there is no build step between an edit and its test.
`npm run build` is only for publishing.

## Tests

| Purpose | Through the lab | On a provisioned machine |
| --- | --- | --- |
| Regular unit tests | `./dev test` | `npm test` |
| Comprehensive Office compatibility tests before release | `./dev comprehensive` | `npm run test:comprehensive` |

Run these independently. Vitest excludes `test/interop/`. The build and package scripts run neither suite.
The [comprehensive suite](interop.md) uses the document corpus and validators on server1. Native Office
checks are separate commands that use generated documents on an idle Windows desktop.

- **Beside the code**: `x.ts` is tested by `x.test.ts`. Quick, no files, no network. Build the input in the test: XML in a
  template string, a document from the model's helpers. A test says one thing about behavior in its name.
- **Corpus** (`test/*.corpus.ts`, `./dev node test/<name>.corpus.ts`): run over thousands of real files in `~/tenoffice/corpus`
  on the server, see `tools/corpus/README.md`. They count and compare, and keep their last result to show what got worse.
  All 47,579 are on server1, server2 has those up to 500 KB, which are 94 % of them. For a sample take
  `./dev small node test/<name>.corpus.ts --every 20`, which goes where fewer are waiting; for the largest files, or for
  all of them, `./dev long`, which is always server1.
- **What is lost** (`test/losses.corpus.ts`): `docx,xlsx,pptx,odt` for what files no longer hold after opening and saving, parts and
  XML, and words; `docx --as odt` for what a document no longer says in another format, and whether `onWarning` said so.
  `./dev small node test/losses.corpus.ts docx --sample 300`.
- **Reference renderings**: LibreOffice's rendering of the corpus is in `~/tenoffice/reference`, see
  `tools/reference/README.md`. `tools/compare` renders with tenoffice and measures the difference:
  `./dev node tools/compare/run.ts word` takes the same varied 100 documents each time (`--sample 300`, `--format docx`,
  `--all`) and says what got better or worse; `--only <name or hash>` a few; `--show <name or hash> --page 2` makes one
  picture of a page, theirs, ours and both on top of each other. "As good as the same" are documents with every word
  within a point of its place and nothing on the first pages that the other picture does not have ("strange"); "clearly
  wrong" those that crash, lack a tenth of the words, have half of them on other lines, or whose pages show
  things that are not there in the other at all, or in another color. Where a word is means where its letters begin on the
  line they stand on. Sheets are laid out with the rows and columns that LibreOffice prints, which are not quite those of
  Excel. Since December 26, 2026 (UTC) dates of today (`TODAY()`, date fields) are those of the day the reference was made, and
  documents whose pages change with the time of day or with random numbers are left out; the summary says how many. Scores
  from before that are not comparable.
- **What we write, drawn by LibreOffice** (`./dev small node tools/compare/converted.ts doc:docx --sample 60`): it draws the original and
  what we made of it, so our own layout has no part in it. Of the worst it shows as well what LibreOffice's own conversion comes to, or with
  `--pairs`, for documents that the corpus has in both formats, the file beside it, which as a rule Office wrote. What came out
  of it is in `docs/checklist/converted.md`.
- **In real Office** (`tools/office`, on a Windows computer that has it; the tests need none): `samples.ts` writes the examples in every format,
  and real documents after random edits; `check.ps1` opens them in Word, Excel or PowerPoint, unseen and without macros, and says what is in
  them, with `-Look` also as pictures. With `-Record` it keeps every text, value and place, and what Office saves; `record.ts` makes
  `test/office` of that, without the names of people and folders. `test/office.test.ts` then holds our files, our numbers and our reading against
  it anywhere. No test can say whether Office opens a file that is written otherwise than it was then. For that, after a change to how files
  are written: `samples.ts <directory> --only made --changed` gives those that are, and `check.ps1` opens them. A file that Office refuses goes
  to `test/office/refused`, with a rule in `test/strict` that finds why.
  `--only edited --edited 9 --steps 25 --seed 7005` makes real documents after random edits, `--only commands` the largest example after each kind of
  edit by itself, `--only charts` every kind of chart. `--trace <id or name>` writes one of the edited ones after each of its edits: opened in turn, they
  show which edit broke it. `pairs.sh <picture.png> <file.pptx…>` puts PowerPoint's drawing and ours side by side.
- **How far we are from Office itself**: `samples.ts <dir> --only real --edited 30 --seed 1` picks harmless documents of the corpus, `check.ps1 -Pdf` has
  Office save a PDF of each, `node tools/reference/office.ts <directory of the PDFs>` lays these out as references on the server, and
  `./dev small node tools/compare/run.ts slides --office` (or `word`, `sheets`) measures us against them, with a list of the worst. Take other seeds for more.
  Excel lays sheets out on the papers that its printer has. The one used here had no A4, so `tools/compare/ours.ts` (`onItsPapers`) does with our pages what Excel
  did with its own; with another printer that must be asked again.
- `tools/office/lines.ts` makes workbooks in all fonts, `tools/office/rows.ps1` lets Excel measure and print them, and `lines.ts read` turns that into the tables of
  `src/sheets/layout/excel-lines.ts`. On Windows, `tools/office/letters.ps1 -CheckWrap` checks line breaks at 100% display scaling.
  `tools/office/sheets.ps1` checks repeated subtotals under a filter and which formatted rows extend the print area.
  `tools/office/charts.ps1` builds two empty plots and checks the chart parts Excel writes after removing the last stock series.
  Both use a new, unsaved workbook. The print check needs a default printer.
- **What Excel calculates**: `test/office/formulas.json` has formulas with Excel's answers, and `test/formulas-excel.test.ts` holds us to them. For new
  ones: `test/formulas-random.corpus.ts --ask <dir>` writes workbooks, `tools/office/calculate.ps1` has Excel calculate them, `--answers <dir>`
  (same `--each`, with `--errors`) compares, `--record` keeps what agrees. Count with a seed that nobody has corrected anything by. `calculate.ps1`
  leaves out a workbook that Excel does not finish: never compare a half calculated one. What Excel accepts at all is asked by `signatures.ps1`.
- **PDFs in other readers** (`test/pdf.corpus.ts`): what qpdf, Poppler and pdf.js find in them, and with `--verapdf` whether they are PDF/A and
  PDF/UA; `node tools/pdf.ts <document> <out.pdf> '{ "forms": true }'` for one, with any options. `test/print.browser.ts` prints documents in browsers.
- **Shows as films** (`node tools/film.ts deck.pptx film.mp4`, or `sheet.png --stills 1,2.5` to look at some moments): plays a presentation from its
  file with its transitions and animations, and paints every picture of it. Those of `examples/slides/effects` were made with it.
- **At random** (`*.fuzz.test.ts`): `FUZZ=2000 SEED=1` for more sessions, or for one again, on the server (`./dev bash -c "FUZZ=2000 npx
  vitest run src/core/edit/network.fuzz.test.ts"`, or with `./dev long`).
- **In browsers** (`test/*.browser.ts`, `./dev node test/equations.browser.ts`): clicking, typing and dragging in Chromium;
  `--pictures <directory>` to look at. `test/slides-day.browser.ts [pitch, lesson or poster]` makes whole presentations as a person does, and saves and opens
  them; look at its pictures when input or painting has changed, for much of what it finds no single test would (`--browser firefox` or `webkit`).
- A bug found in a real file gets a small test beside the code that fails without the fix. Files from the corpus do not
  go in the repository.

## Checklists

`docs/checklist/<area>.md` lists what the specification has, element by element, function by function, with its state:

- `[x]` done and tested, `[~]` partly (say what is missing), `[ ]` not yet, `[-]` left out on purpose (say why).

Whoever changes the state of something changes the list with it. The specifications are on the server in
`~/tenoffice/specs` (`INDEX.md` there), as text to search.

## Style

- TypeScript that is only types erased: no enums, no namespaces, no parameter properties. Imports name the `.ts` file.
- Plain functions and data. A class only where there is state to keep (a reader over bytes, the editor).
- Named exports. No `any`, no casts to silence the compiler where a check would do, no non-null `!` but on indexes that are
  known to be there.
- A file opens with a comment saying what it is for and what one needs to know to read it. Comments say why, or what the
  format demands ("Word ignores this when…", with the section of the specification). They do not repeat the code.
- Tables of data over chains of conditions: most of a file format is a mapping, and should look like one.
- Two spaces, single quotes, semicolons, lines to about 130 characters. American spelling.
- Small files by subject. If a file passes some 600 lines, it is probably two subjects.
- No code copied from other office suites: their behavior is a reference, their source is not ours to take.

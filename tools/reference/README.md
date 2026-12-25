# Reference

What tenoffice is measured against: LibreOffice's rendering of every corpus document, the fonts both use, and the specifications.
All of it is on server1 below `~/tenoffice`.

## Renderings

`~/tenoffice/reference/<sha256>/`, for the `sha256` of a document in `corpus/index.json`:

| File | |
|---|---|
| `meta.json` | `ReferenceMeta` in `render.ts`: `status` (`ok`, `failed`, `timeout`, `encrypted`), `error`, `pages`, `fonts`, `sheets`, LibreOffice's version. Written last: without it there is no reference yet. |
| `doc.pdf` | LibreOffice's PDF. If all of it took too long, only the pages of `pageRange`. |
| `page-001.png` … | the first 20 pages at 96 dpi (`dpi` in `meta.json` says so if a huge page needed less) |
| `text.json` | `{ pages: [{ width, height, words: [[text, x0, y0, x1, y1], …] }] }`, in points from the top left, at most 200 pages |
| `values/001.csv` … | spreadsheets, a file per sheet in order (names in `meta.sheets`): values in full precision |
| `shown/001.csv` … | the same sheets as their number formats show them |

Values are what LibreOffice has after loading: for files saved by Excel mostly Excel's own stored results, else calculated.
A document that LibreOffice cannot load is a result too.

```
./dev bash tools/reference/service.sh start            # in the background: everything still missing
./dev bash tools/reference/service.sh status           # is it running, and counts per format
./dev bash tools/reference/service.sh stop
./dev node tools/reference/render.ts --sha 3f2a        # one document, now
./dev long node tools/reference/render.ts --format rtf --limit 50 --jobs 2
./dev bash tools/reference/service.sh start --retry timeout --timeout 300
./dev node --test tools/reference/reference.test.ts
```

However far it is, what is done is a varied sample: the formats take turns, within each format its sources; damaged and encrypted
documents come last. The job is safe to stop and start; finished documents are skipped. It waits for a place in `tools/queue.sh` and keeps
it to the end, with 2 workers (`JOBS=`), 4 GB, and no network, because documents may link to anything. Its log is
`~/tenoffice/logs/reference.log`. After a reboot, start it again.

`timeout` means more than 90 s (`--timeout`) of processor time, not of the clock, so that a busy machine does not change the result;
running out of memory, or 15 times as long by the clock, counts as the same.

## Fonts

`~/tenoffice/fonts` holds every font, `~/tenoffice/fonts.conf` makes fontconfig see only those, and `fonts.json` here says the same
to our renderer: `families` (file, index in a collection, weight, style, stretch), `aliases` (Calibri → Carlito, …) with their `kind`
(`metric`: same advance widths, `similar`: only looks alike, `symbol`: needs its characters mapped), `generic`, `language` for CJK,
`default`. `soffice` on server1 uses this configuration by itself; for Chromium set `FONTCONFIG_FILE=$HOME/tenoffice/fonts.conf`.

A family that neither the fonts nor the aliases know: LibreOffice takes Liberation Serif in `docx` and `rtf` documents, Liberation Sans
(the `default`) in `fodt`, `xlsx` and `pptx`. Programs started without `FONTCONFIG_FILE` get the same fonts and aliases, but the machine's
others too (`~/.config/fontconfig/conf.d/50-tenoffice.conf`).

```
./dev node tools/reference/fonts.ts                    # fetch, write fonts.conf and fonts.json, check every alias
./dev pull tenoffice/repo/tools/reference/fonts.json tools/reference/
```

Change `fonts.sources.json` (where fonts come from, with licenses) and `fonts.aliases.json` (what replaces what), not `fonts.json`.
Licenses differ: Tahoma is Wine's (LGPL) and the URW fonts are AGPL with a font exception; look before shipping one.

## Specifications

`~/tenoffice/specs`, see `INDEX.md` there: ECMA-376 5th edition with its schemas and preset shapes, Microsoft's [MS-*] documents, RTF 1.9.1,
OpenDocument 1.3 and 1.4 with schemas, Unicode 18 data. Every PDF has its text beside it.

```
./dev node tools/reference/specs.ts
ssh server1 "rg -n 'sprmPDyaLine' tenoffice/specs/microsoft/MS-DOC.txt"
```

## Machine

`toolchain.sh` installs everything on an Ubuntu machine and skips what is there:

```
./dev bash tools/reference/toolchain.sh                # or single steps: apt node bun python browser office versions
```

Installed on server1 (2026-12-25, Ubuntu 26.04):

| | |
|---|---|
| Node, Bun | 26.15.1 (LTS), 1.5.0 |
| LibreOffice | 26.8.4.1, from documentfoundation.org, in `/opt/libreoffice26.8` |
| Poppler, MuPDF, QPDF, ImageMagick | 26.01.0, 1.27.0, 12.3.2, 7.1.2-18 |
| fontconfig, ripgrep, jq | 2.17.1, 15.1.0, 1.8.1 |
| Playwright | 1.66.1 with Chromium 1260, in `~/tenoffice/opt/playwright` |
| Python 3.14.4, `~/tenoffice/venv` | openpyxl 3.1.5, python-docx 1.2.0, python-pptx 1.0.2, odfpy 1.4.1, XlsxWriter 3.3.7, Pillow 13.0.0, NumPy 2.5.5, scikit-image 0.26.0, fontTools 4.69.1, olefile 0.47, lxml 6.2.1, msoffcrypto-tool 6.1.2 |

`/usr/local/bin` has `node`, `npm`, `npx`, `bun` and a `soffice` that uses the lab's fonts.

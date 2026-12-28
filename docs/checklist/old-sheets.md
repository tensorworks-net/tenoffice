# Spreadsheets before Excel, and two kinds of text

Read, not written: `src/sheets/lotus`, `src/sheets/quattro`, `src/sheets/eth`, `src/sheets/prn`. All give values, text, dates and number formats, widths of columns, and the sheets with their names.

| Format | Files | Checked with |
|---|---|---|
| `lotus` | wks, wk1, wk2, wk3, wk4, 123, Symphony, and wks of Microsoft Works for DOS and Windows | 15 real files against LibreOffice (wks, wk1, wk3, wk4, 123, Works), cell by cell. wk2 has the records of wk1, and no real file was found |
| `quattro` | wq1, wq2, wb1, wb2, wb3, qpw | 7 real files against LibreOffice (wq1, wb1, wb2, qpw). The one qpw has a single cell; wq2, wb3 and the rest of qpw are only checked with records built in the tests |
| `eth` | SocialCalc, EtherCalc | a file that another program wrote, and tests |
| `prn` | text in columns, padded with spaces, as Excel and 1-2-3 print it | a file that another program wrote, and tests |

- [x] Text: LICS and LMBCS of Lotus with its groups; the pages 437 and 850 of DOS; windows-1252. Another can be said with `encoding`, for files from countries where the programs used the system's own
- [x] Number formats: those of the programs, and the ones that people made in Quattro Pro for Windows, in the language of Excel
- [x] Where they have them plainly: alignment, hidden columns and sheets, merged cells and comments
- [x] prn has no columns, only gaps: they are found where a gap goes through nearly all lines. A text that runs over the edge of its column stays joined with the next one; tabs, commas and semicolons are read as csv is
- [x] Limits: 1024 sheets, `repeated` for series of cells and widths of many columns (`setLimits`), `tools/fuzz.ts wk1 wk4 wb1 qpw eth prn` and bombs
- [-] Formulas: their results are there, and a warning says so once
- [-] Fonts, colors, borders, heights of rows, charts and pictures
- [ ] Files with a password: refused as `unsupported`
- [ ] Works for the Macintosh and Works 6 and later (xlr): named, not read

The formats are described in Lotus' own documents on its worksheet files, in the notes of the SheetJS project and in the source of libwps. Real files are few, so what is rare in them may be wrong here:
one that is read wrongly is worth more than any description.

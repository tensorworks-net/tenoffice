# What we write, drawn by LibreOffice

`tools/compare/converted.ts` has LibreOffice draw a document and what we made of it, and compares the two pictures and the words. Samples of 60 files of the corpus, 2026-12-26. The score is from 0 to
100. Files that change with the time of day are left out. A difference may also be LibreOffice's own between two formats, so the worst are looked at beside its own conversion.

| from → to | files | median | above 90 | |
|---|---|---|---|---|
| docx → docx | 60 | 100 | 95 % | |
| doc → doc | 59 | 100 | 100 % | |
| odt → odt | 52 | 100 | 83 % | before corrections in odt |
| xlsx → xlsx | 59 | 100 | 90 % | |
| pptx → pptx | 56 | 100 | 100 % | |
| doc → docx | 59 | 97.7 | 73 % | before the corrections below |
| doc → odt | 59 | 98.9 | 80 % | before corrections in odt |
| odt → docx | 52 | 97.8 | 60 % | before the corrections below |
| odt → doc | 52 | 98.2 | 58 % | before the corrections below |
| xls → xlsx | 58 | 78.0 | 16 % | before the tool left out the name of the program, see below |
| xls → xlsx, `--pairs` | 52 | 84.7 | 31 % | |
| ppt → pptx | 57 | 93.7 | 61 % | |
| ppt → pptx, `--pairs` | 26 | 94.7 | 73 % | |

- [ ] Not measured: 30 of the 41 pairs. All with rtf, docx → doc and odt, all others of xls, xlsx, xlsb, ods, and all others of pptx, ppt, odp. The rows marked "before" have not been measured again
- [x] Corrected, each drawn again. In doc: hidden codes of XE and TC (idxexample.odt 63 → 98), thin lines (TestTextTable.odt 25 → 95). In docx: automatic space, pictures of newer charts. For docx, doc
  and rtf: levels of lists say themselves what their character style says (beijing_1.odt to doc 50 → 77, LibreOffice's own 76). In xlsx: widths of columns (countif.xlsx 67 → 100)
- [ ] rtf: the bullets' look is written the same way, but nothing with rtf was drawn. If text in tables is too small in rtf → docx, `strictIfSame` (`src/word/resolve/strict.ts`) in
  `src/word/rtf/read.ts` is the cure; a table style there may say a size only because Word repeats `\fs20`
- [ ] odt, causes proven by changing only that in our file: `style:layout-grid-standard-mode="true"` in `style:default-page-layout` (Summary_of_Science.doc: 297 of 301 words right instead of 11);
  `style:vertical-rel="paragraph"` instead of `paragraph-content` (Template.doc, 4f0a1fb81c11: 356 of 356 instead of 130); the tab after the number of a note
  (continuous-endnotes-move-backwards.doc); a style of the file's own named Normal beside Standard (Input.odt, eng_spa_mult.odt, Users.odt). The agent for odf has the list; see `odf.md` for what is done
- [ ] Causes not known: image_with_textbox_caption.docx to itself (39.6, LibreOffice's own 66.1); a4-hoch-und-quer-SMALL.odt--OUT-new.odt to doc (11.5, own 100: an empty frame in the line)
- [-] LibreOffice's own differences, not to be copied. doc: it cuts line spacing to whole percent (docSlovak.doc), leaves out `balanceSingleByteDoubleByteWidth` (101_fdo#72884.doc) and the lowering of
  pictures in the line (welcome.odt). xls: it computes automatic heights of rows again, and shows TRUE as 1 (BoolFormula.xls). ppt: bullets, space in percent, autofit; the pptx that Office made of
  8 of the 14 worst has the same score as ours. docx: `w:position="6pt"` (word-run-formatting.docx), fp-00-control.docx
- [x] LibreOffice rounds heights of rows to whole pixels in an xlsx that says it is from Microsoft Excel, so the tool leaves out that name where the original is no xlsx. The library keeps it
- [ ] Of 28 pairs drawn on 2026-12-26 none crashed. The best is docx → odt (100 in the middle document), the weakest xlsx → ods 37, xlsb → ods 63 and xls → ods 65, partly by LibreOffice's own rules. Not looked
  into: `0066-docx` (13.8 pt too low) and `0130-docx` to doc, `1.docx` to odt, `Sample_12.ppt` and `42486.ppt` to odp, `Bug52032_3.doc` from rtf. odp and sheets were not drawn again after the corrections

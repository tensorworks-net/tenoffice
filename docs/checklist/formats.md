# File formats

What there is, what is read and written here, and what is known of the rest. The list was made from the import filters of LibreOffice 26.8
(226 of them), with what other programs of an office save. How common a format is, is a judgment for offices of today: *daily*, *often* (some
offices meet it every week), *now and then* (a few times a year, or only in one country or trade), *archives* (old files, seldom new ones),
*rare* (most people never see one). Work is meant for reading text, tables, styles and pictures: *little* (a day or less, because something
here already does most of it), *some* (several days), *much* (weeks), *very much*.

`[x]` read (and written where it says so), `[~]` in part, `[ ]` could be done, `[-]` left out on purpose. `sniff` knows all those with a name
in the last column, and says what they are, so that an application can tell its user.

## Text

| | Format | Extensions | How common | Specification | Work | `sniff` |
|---|---|---|---|---|---|---|
| [x] | Word 2007 and later, read and written | docx docm dotx dotm, flat xml | daily | ECMA-376, ISO 29500 | done: docx.md | `docx` … |
| [x] | Word 97–2003, read and written; Word 2, 6 and 95 read | doc dot | daily | [MS-DOC] | done: doc.md | `doc` |
| [x] | Rich Text Format, read and written | rtf | often | Microsoft's RTF 1.9.1 | done: rtf.md | `rtf` |
| [x] | OpenDocument text, read and written | odt ott odm fodt | often | OASIS, ISO 26300 | done: odf.md | `odt` … |
| [x] | Web pages, read and written; web archives read | html htm mht | daily | WHATWG, RFC 2557 | done: html.md | `html`, `mht` |
| [x] | Markdown, plain text, read and written | md txt | daily | CommonMark, GFM | done: html.md | `md`, `txt` |
| [x] | Word 2003 XML, read | xml | archives | Microsoft's schemas | done: docx.md | `xml-word2003` |
| [~] | EPUB 3, read and written; EPUB 2 read | epub | often | W3C EPUB 3.3 | done: epub.md | `epub` |
| [~] | Apple Pages since 2013, read | pages | often | none | some left: iwork.md | `pages` |
| [ ] | Apple Pages '09 | pages | archives | none (XML) | some | `pages09` |
| [ ] | Hangul (HWP 5, HWPX) | hwp hwpx | daily in Korea, else never | published by Hancom; HWPX is KS X 6101 | much | `hwp` |
| [ ] | OpenOffice.org 1 text | sxw stw | archives | published with the program | little: the reader of ODF with other names | `sxw` |
| [ ] | WordPerfect 5 to X9 | wpd wp5 | now and then (American courts and lawyers) | Corel's kit describes 6 and later | some | `wordperfect` |
| [ ] | Microsoft Works text | wps | archives | none | some | `works` |
| [ ] | FictionBook | fb2 | now and then (Russia) | published schema | little | `fb2` |
| [ ] | AbiWord | abw zabw | rare | its source | little | `abiword` |
| [ ] | StarOffice 3 to 5 | sdw | rare | none | much | `staroffice` |
| [ ] | Lotus Word Pro | lwp | archives | none | much | `wordpro` |
| [ ] | Windows Write | wri | rare | known | little | `write` |
| [-] | Word for DOS, MacWrite, ClarisWorks, T602, Pocket Word, UOF, DocBook, LaTeX, PalmDoc, Kindle | | rare | mixed | nobody in an office sends these | some |
| [-] | PDF | pdf | daily | ISO 32000 | very much, and it has pages, not a text | `pdf` |

## Sheets

| | Format | Extensions | How common | Specification | Work | `sniff` |
|---|---|---|---|---|---|---|
| [x] | Excel 2007 and later, read and written | xlsx xlsm xltx xltm | daily | ECMA-376, ISO 29500 | done: xlsx.md | `xlsx` … |
| [x] | Excel binary workbook | xlsb | now and then | [MS-XLSB] | done: xlsb.md | `xlsb` |
| [x] | Excel 97–2003 and before | xls xlt | daily | [MS-XLS] | done: xls.md | `xls` |
| [x] | OpenDocument spreadsheet | ods ots fods | often | OASIS, ISO 26300 | done: odf.md | `ods` … |
| [x] | Text with commas or tabs, web pages, SYLK, DIF, dBase, Excel 2003 XML | csv tsv html slk dif dbf xml | daily (csv), else archives | mixed | done: converted.md | `csv` … |
| [~] | Apple Numbers since 2013, read | numbers | often | none | some left: iwork.md | `numbers` |
| [ ] | Apple Numbers '09 | numbers | archives | none (XML) | some | `numbers09` |
| [ ] | OpenOffice.org 1 spreadsheet | sxc stc | archives | published with the program | little: the reader of ODF with other names | `sxc` |
| [ ] | Gnumeric | gnumeric | rare | its source; XML in gzip | little | `gnumeric` |
| [x] | Lotus 1-2-3 and Symphony, read | wks wk1 wk2 wk3 wk4 123 | archives | published for the versions before Windows | done: old-sheets.md | `lotus` |
| [x] | Quattro Pro, read | wq1 wq2 wb1 wb2 wb3 qpw | archives | in part | done: old-sheets.md | `quattro` |
| [~] | Microsoft Works spreadsheet, for DOS and early Windows, read. Not the one for the Macintosh, nor xlr | wks | archives | none | done: old-sheets.md | `lotus`, `works` |
| [x] | SocialCalc and EtherCalc, and text in columns (prn), read | eth prn | rare | its source; none | done: old-sheets.md | `eth`, `prn` |
| [-] | Multiplan, StarCalc, UOF | | rare | mixed | nobody in an office sends these | some |

## Slides

| | Format | Extensions | How common | Specification | Work | `sniff` |
|---|---|---|---|---|---|---|
| [x] | PowerPoint 2007 and later, read and written | pptx pptm potx ppsx … | daily | ECMA-376, ISO 29500 | done: pptx.md | `pptx` … |
| [x] | PowerPoint 97–2003 | ppt pps pot | daily | [MS-PPT] | done: ppt.md | `ppt` |
| [x] | OpenDocument presentation | odp otp fodp | often | OASIS, ISO 26300 | done: odf.md | `odp` … |
| [ ] | Apple Keynote since 2013 | key | often | none | some: what is known is in iwork.md | `key` |
| [ ] | OpenOffice.org 1 presentation | sxi sti | archives | published with the program | little: the reader of ODF with other names | `sxi` |
| [-] | PowerPoint 95 and before, StarImpress, UOF | ppt sdd | rare | none | much for very few files | some |

## Drawings and the rest

| | Format | Extensions | How common | Specification | Work | `sniff` |
|---|---|---|---|---|---|---|
| [ ] | OpenDocument drawing | odg otg fodg | now and then | OASIS | little: pages of a presentation | `odg` |
| [x] | Visio since 2013: drawings, templates, stencils | vsdx vsdm vstx vstm vssx vssm | often | [MS-VSDX] | done: visio.md | `vsdx` … |
| [x] | Visio 2003–2010 in XML, read and written | vdx vsx vtx | archives | published by Microsoft | done: visio.md | `vdx` … |
| [~] | Visio before 2013, read | vsd vss vst | often | none | little is left: visio.md | `vsd` … |
| [x] | Excalidraw, read and written | excalidraw | often | none; its source is public | done: visio.md | `excalidraw` |
| [ ] | Publisher | pub | now and then | none | much | `publisher` |
| [ ] | OpenDocument formula | odf | rare | MathML | little: math.md has the reader | `odf-formula` |
| [-] | Project, OneNote, Access, Outlook, AutoCAD | | often | mixed | no text, table or presentation: named only | `project` … |
| [-] | CorelDRAW, FreeHand, PageMaker, QuarkXPress, CGM, DXF | | rare | mixed | trades of their own | some |

WPS Office's own wps, et and dps are Word, Excel and PowerPoint files of 97–2003 under other names, and are read.

## What to make next, by what it brings for its work

1. Keynote (iwork.md). 2. OpenOffice.org 1 and odg, with the readers that are there (about 540 and 230 samples in the corpus). 3. Gnumeric (156; gzip and XML). 4. HWP 5, if Korea matters (14).
5. WordPerfect, Works. Nothing of 2 to 5 has been begun.

The corpus has 27 new sources with these formats (1430 files, on server1). Its index does not know them yet: `./dev long node tools/corpus/index.ts`.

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

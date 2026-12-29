# Packages and document properties

## Zip (`core/package/zip.ts`)

PKWARE APPNOTE 6.3, as far as ECMA-376 part 2 annex C and OpenDocument part 2 §2 allow it.

- [x] Central directory, local headers, stored and deflated entries, UTF-8 names, folders (left out), comments
- [x] Zip64: sizes, offsets, more than 65,535 entries. Written only where it is needed
- [x] Sizes that follow the data (data descriptors)
- [x] Damaged archives: something before or behind them, wrong sizes and checksums, two entries of one name (the later counts), backslashes in names. Without a
  directory, or with a damaged one, the entries that are whole are found by their own headers
- [ ] The part of an entry that is there when a file was cut off in the middle of it
- [~] Names that are not UTF-8: read as UTF-8 whatever the flag says. Code page 437 is not looked for
- [-] Checksums are not verified: a file with a wrong one is read all the same
- [-] Encryption of zip itself, other methods (Deflate64, BZip2, LZMA), archives in several files, signatures: not allowed in office files. Refused, saying which
- [x] Writing: the same files give the same bytes (no dates), what is compressed already is stored, `mimetype` can be first and stored for OpenDocument

## Deflate (`inflate.ts`, `deflate.ts`, `checksum.ts`)

RFC 1950, 1951, 1952.

- [x] Inflate: stored, fixed and dynamic blocks; zlib and gzip wrappers; where the compressed data ends
- [x] Deflate: stored, fixed and dynamic blocks, whichever is shortest; `fast` and `normal`; zlib wrapper
- [x] CRC-32, Adler-32
- [x] Results over 1 GB are refused
- [-] Preset dictionaries: nothing in office files uses them
- [-] Checksums in the wrappers are not verified when reading

## Open Packaging Conventions (`opc.ts`, `flat.ts`, `references.ts`)

ECMA-376 part 2.

- [x] Parts, matched without case; content types, by extension and by part; relationships of parts and of the package, internal and external
- [x] Names with spaces and letters beyond ASCII: percent-encoded in the file, plain for whoever uses the package
- [x] Relationship types of Strict files (ISO/IEC 29500 part 1), Transitional ones and others in full
- [x] A package in one XML file (Flat OPC)
- [~] Markup compatibility (part 3): `mc:AlternateContent` is resolved with `chooseAlternates`. `mc:Ignorable`, `mc:ProcessContent` and `mc:MustUnderstand` are left to
  the readers. Prefixes in `Requires` are taken for the usual ones, whatever the file binds them to
- [-] Interleaved parts (`[0].piece`): allowed by the standard, but no office application writes them
- [-] Digital signatures: none outlives a change. They are neither verified nor made

## XML (`xml.ts`, `namespaces.ts`)

- [x] Elements, attributes, text, CDATA, comments, processing instructions, character references, entities that the document type defines
- [x] Namespaces: whatever prefix a file has, names come with this library's. Unknown ones keep theirs, with the declaration
- [x] UTF-8, UTF-16 with and without a mark, and what the declaration names if `TextDecoder` knows it
- [x] White space in attributes, line ends
- [x] Hostile files: at most 1000 elements deep, at most 10 million characters out of entities, and entities within entities are not expanded
- [-] External entities and document types are never fetched
- [~] Well-formedness is not enforced: end tags with another name, attributes given twice (the last counts) and `<` in attributes pass
- [ ] Parts of more than 512 MB, which is what a string can hold. Refused as `unsupported`

## Compound files (`cfb.ts`)

MS-CFB.

- [x] Reading: versions 3 and 4, any size of sector, FAT, DIFAT, mini stream, storages in storages, class ids, names without case
- [x] Damaged files: chains that end early, go in circles or lead nowhere, sizes that are wrong, trees that have lost entries (their streams are found in the root)
- [x] Writing: version 3, sorted red-black trees, class ids. The same content gives the same bytes
- [-] Dates and state bits of storages: neither read nor written. Office does not use them
- [~] Streams of more than 4 GB, which only version 4 has: the size is cut to 32 bits

## Encryption (`crypto/`, `unlock.ts`)

MS-OFFCRYPTO, MS-XLS 2.2.10, MS-DOC 2.2.6, MS-PPT 2.3.7, OpenDocument 1.4 part 2 §4.

- [x] OOXML, agile: AES with 128, 192 and 256 bits, MD5, SHA-1, SHA-256, SHA-384, SHA-512. Read and written (AES-256, SHA-512)
- [x] OOXML, standard: AES with 128, 192 and 256 bits. Read and written (AES-128)
- [ ] OOXML, agile with DES, 3DES, RC2, or chained by cipher feedback: refused as `unsupported`. Office writes these only if an administrator makes it
- [-] The seal of agile files (`dataIntegrity`) is written but not verified: a damaged file is read as far as it goes, as one without a password is
- [-] OOXML, extensible (4.3 with other providers), encryption with certificates, rights management: need something other than a password
- [x] Word, Excel and PowerPoint 97: 40-bit RC4; RC4 with CryptoAPI, 40 to 128 bits; the properties hidden with it
- [x] Excel: XOR obfuscation, before and since Excel 97
- [~] Word: XOR obfuscation, before and since Word 97. Written after the specification, but there is no such file to try it on
- [~] Writing binary files with a password: there is a cipher and its header (`newRc4`), which the writers of the formats have to apply
- [x] OpenDocument: Blowfish (until 1.1), AES-256 in chains (1.2), AES-256-GCM with Argon2id (LibreOffice 24.8). Read; written with AES-256 in chains
- [x] The mistake in OpenOffice's SHA-1, on which the passwords of some old files depend
- [-] OpenDocument encrypted with OpenPGP keys: refused as `unsupported`
- [x] Files that Office encrypts without asking (`VelvetSweatshop`, `/01Hannes Ruescher/01`) open without a password
- [x] A password that is missing or wrong is a `DocumentError` with the reason `password`
- [x] The 16-bit hash that protects sheets (`passwordVerifier`)

## Kinds of files (`sniff.ts`)

By content; the name only decides where that leaves it open.

- [x] docx docm dotx dotm, xlsx xlsm xltx xltm xlsb, pptx pptm potx potm ppsx ppsm, by the type of the main part, or by its name
- [x] vsdx vsdm vstx vstm vssx vssm, by the type of the main part
- [x] vsd by its stream `VisioDocument`, vdx by its root; vss vst and vsx vtx are the same inside: told by the name
- [x] odt ott ods ots odp otp odg, fodt fods fodp
- [x] doc dot xls xlt ppt, and Word and Excel files from before compound files
- [~] pps and pot are the same as ppt inside: told by the name
- [x] Files of Office 2003 in XML, packages in one XML file
- [x] excalidraw, by the `type` that its JSON begins with; as `excalidraw` too what Excalidraw puts on the clipboard
- [x] rtf, html, mht, slk, dif, dbf, epub, and Pages and Numbers since 2013
- [x] Lotus 1-2-3, Quattro Pro (by itself or in a compound file) and Works, by the version in their first record; eth by its first line; prn by its name only
- [x] What cannot be read has a name for people (`noun`: "a PDF", "a Publisher document"): `others.ts`, and the last column in formats.md
- [~] csv, tsv, md, txt: by the name if it has one of theirs, else guessed from the first lines, which is right for most tables but not for all
- [ ] Text in UTF-32: taken for binary data
- [x] Whether it has a password. Of an encrypted OOXML file only the name tells which it is, else the format is `ooxml`

## OOXML document properties (`core/document/ooxml-properties.ts`)

ECMA-376 part 2 §11 (core properties), part 1 §22.2 (extended), §22.3 (custom), §22.4 (variant types).

- [x] Core: title, subject, creator, keywords, description, language, lastModifiedBy, lastPrinted, created, modified, category, contentStatus, revision
- [x] Core: identifier, version, contentType, and anything else: kept in `extra`
- [x] Extended: Template, Manager, Company, Application
- [x] Extended: TotalTime, HyperlinkBase, and anything else not named here: kept in `extra`
- [-] Extended: Pages, Words, Characters, CharactersWithSpaces, Lines, Paragraphs, Slides, Notes, HiddenSlides, MMClips, PresentationFormat, HeadingPairs,
  TitlesOfParts, HLinks, HyperlinksChanged, LinksUpToDate, ScaleCrop, SharedDoc. The application counts or lists these when it saves, so they are stale after
  any change, and it makes them anew. Left out when writing
- [-] Extended: DocSecurity (says what other parts of the file say), DigSig (a signature does not outlive a change), AppVersion (of the application that saved
  the file). Left out when writing
- [x] Custom: text (lpwstr), whole numbers (i4), real numbers (r8), booleans, dates (filetime)
- [x] Custom of other simple types (lpstr, bstr, date, cy, decimal, i1–i8, ui1–ui8, r4): shown as text or a number, and written back in their own type until
  their value is changed
- [~] Custom, linked to a place in the document (`linkTarget`): the link is kept until the value is changed; the value does not follow its place
- [x] Custom vectors, arrays, blobs, streams, empty and null, class ids, errors: not shown, kept in `extra`
- [x] Dates that are not dates are not written, for Office refuses such a file
- [x] Strict files' relationship types

## OpenDocument properties (`core/document/odf-properties.ts`)

OpenDocument 1.4 part 3 §4.3.

- [x] title, subject, description, language, initial-creator, creator, generator, creation-date, date, print-date, keyword, editing-cycles
- [x] template: its title, and the address as long as the title stays the same
- [x] user-defined: string, float, boolean; dates and times as text, written back with their type
- [x] Company, Manager, category and status, which OpenDocument has no element for: among the user-defined ones, where LibreOffice puts them
- [x] editing-duration, printed-by, auto-reload, hyperlink-behaviour and all else: kept in `extra`
- [-] document-statistic: counted by the application when it saves, so stale after any change

## Properties of binary files (`core/document/ole-properties.ts`)

MS-OLEPS, MS-OSHARED 2.3.3.

- [x] SummaryInformation: title, subject, author, keywords, comments, template, last author, revision, printed, created, modified, application
- [x] SummaryInformation: time spent editing, kept in `extra` as OOXML has it
- [x] DocumentSummaryInformation: category, manager, company, status, language
- [x] Custom: text, numbers, booleans, dates (which become text)
- [x] Text in any code page that `codepage.ts` knows, and in UTF-16
- [-] Counts (pages, words, characters, slides…), titles of parts: stale after any change
- [-] Thumbnail, security, link base, the base for hyperlinks, and custom properties linked to a place in the document: not read
- [-] Vectors, arrays, blobs and streams as custom values: not read

## Code pages (`codepage.ts`)

- [x] Windows 1250 to 1258, 874, 932, 936, 949, 950; ISO 8859; KOI8; Macintosh Roman and Cyrillic; UTF-8 and UTF-16
- [~] DOS 437 and 850, the other Macintosh ones: `TextDecoder` has no decoder for them, read as Western

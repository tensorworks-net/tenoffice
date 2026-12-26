# EPUB

EPUB 3.3 (W3C), and EPUB 2 for reading. `src/word/epub`; `test/books.ts` makes books of documents of the corpus and has epubcheck look at them.

- [x] Read: the pages in their order as one document, each with its styles; pictures, cover, tables, notes, links between pages, what the book says of itself. 120 books of the corpus were read, none failed;
  the slowest took 49 s (4.4 million letters), and time grows evenly with length
- [~] Written: a chapter for each heading of the highest level, table of contents, cover, notes at the end of their chapter, pictures, tables, styles in sizes relative to the text. epubcheck had nothing to say about 54 of 60 books
  (`--number 60 --seed 1`). What it said of the other six (a table and a list inside a line of text, `direction` in the style sheet, mailto links without a real address) was changed and has tests, but
  **epubcheck has not seen it since**: `./dev long node test/books.ts --number 60 --seed 1`, then `--seed 3 --plain`. 200 at once take more than 20 minutes or 4 GB
- [x] An encrypted book says so
- [-] Sheets of paper, headers, footers, page numbers, hidden text, comments: a book has none; what is lost is told by `onWarning`
- [ ] Fonts in the book, read or written; tables of contents for EPUB 2 programs (NCX); page list; vertical text; books of fixed layout as pages; sound and film
- [ ] In `tools/fuzz.ts` and `test/hostile`

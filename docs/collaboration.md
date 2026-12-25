# Collaboration

How several people edit one document, and how undo works. The code is `src/core/edit`: `sequence.ts` (order), `elements.ts`
(what the elements of a sequence are in a value: characters, items, rows, columns), `change.ts` (what is sent), `state.ts`
(what is remembered of it), `replica.ts` (one person's copy), `editor.ts` (history, selection, events), and `binary/`, which
writes changes as bytes. What only workbooks need is in `src/sheets/edit`: `shared.ts`, `canonical.ts`, `axis.ts`,
`cells.ts`, `texts.ts`.

## The idea

Everyone starts from the same document and applies everyone's changes. Whoever has the same changes has the same document,
in whatever order they arrived. That holds because the document is a function of the *set* of changes, never of their
order:

- **Identity, not place.** `slides[3]` means something else after someone deletes `slides[0]`. A change therefore names the
  third slide by what it is: element 3 of the list the document came with, or the element that operation 17 of client 5
  brought in. `Replica` translates between the two in both directions.
- **Nothing for what nobody touched.** The original document needs no ids: its elements are numbered by where they were.
  A list or text gets a `Sequence` when the first change goes to it, a property a `Register`.
- **Hidden, not gone.** A deleted element stays in its sequence, with its content put aside. Changes to things inside it
  still arrive there, so when the deletion is undone it is as if it had been there all along.
- **Undo switches a change off.** What is visible and which value is in force depend only on the changes that are on. Redo
  switches it on. Other people's later changes are not disturbed. One undoes only one's own.

| | Concurrent changes |
| --- | --- |
| property | the latest wins, by Lamport time, then client |
| list, text | all insertions stay, in the same order for all; an element is there unless a deletion of it is on |
| moving in a list | the element is where the latest move that is on put it, once, and edits inside it follow it there |
| formatting | each property of each character is a register. Text typed into a stretch that someone else is formatting is formatted too |
| cell | its content is a register, and so is each property of its format: one person's value and another's color are both there |

A change carries the version it was made with (`after`), and waits until those changes have arrived. One that makes no sense
(from a program with a fault, or a malicious one) is refused with an error, and nothing of what came with it is taken over.

## Grids

`editWorkbook` (`src/sheets/edit`) makes an editor whose workbook can be shared. Cells are registers named by the identities of
their row and column, and rows and columns are sequences, so a value lands in its cell whoever inserts rows above it. A cell of
a deleted row is put aside with it, and one whose row and column were both deleted waits for both. Heights, widths and what is
hidden are properties of the elements, as the look is of characters. The rows of a sheet have no end here (2⁴⁰): what an
insertion pushes over the last one comes back when that is undone.

References are harder: when a row comes in, `=A5` has to become `=A6`, everywhere, for everyone, in any order of arrival.
So there are two workbooks.

- **The canonical one** is what the replica holds and what is sent. Its references are in terms of the original document: `A5`
  means the row that was fifth in the document everyone started from, and the name a sheet had originally stands for that
  sheet. The original document is canonical as it is, so opening one costs nothing. A text that means something that came in
  later begins with U+FFFF and has its references between U+FFFF and U+FFFE, by identity. What is relative (in conditions,
  validations, names) is the distance from its anchor, and so is the end of a picture that keeps its size.
- **The one that is shown** is derived from it: the A1 texts for the present rows, columns and names of sheets. When one of
  these changes, every reference that is concerned is derived again. A range whose end is deleted shrinks to the next row that
  is there, a single cell that is deleted is `#REF!`, and so is the place of a condition or table that has no cell left. Since
  the canonical text stays, all of it is right again when the deletion is undone, whatever others did meanwhile.
- `texts.ts` says where all texts with references are and how each is read. What else happens to the things they are in when
  rows come and go is for `shiftReferences` (`REFERENCES` in `shift.ts`). A new place for references has to be in both.
- Commands still return complete operations (the insertion, then `shiftReferences`), so that applying them to a plain document
  is right. In an editor most of the second part turns out to be true already and nothing is sent for it.
- Two people may give two sheets the same name at once. The one that has been there longer keeps it, the other shows as
  `Name (2)`.

What merging cannot know: two people who make a table or name `Sales` at once have two of them, and two who each delete one of
the last two sheets have none left. An application that cares looks after a merge, and corrects it with an edit.

## What an application has to do

Give every participant the same original document, pass `editor.changes(since)` around, call `editor.merge`. Any transport
will do; order and duplicates do not matter. A server that keeps the original and the list of changes can admit someone new.
From time to time, when nobody is connected, it can write the document out and start over from that.

Changes are plain data that JSON can carry, except for the bytes of pictures that were put in. `encodeChanges` and
`decodeChanges` (`core/edit/binary`, an entry point of its own) write them as bytes, pictures included: typing takes a byte or
two for a letter. Pictures stay in the log, and in `media`, when putting them in is undone, for it may be redone. They are gone
when the document is written out and started over from.

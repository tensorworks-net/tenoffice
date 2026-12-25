# Collaboration

How several people edit one document, and how undo works. The code is `src/core/edit`: `sequence.ts` (order),
`change.ts` (what is sent), `replica.ts` (one person's copy), `editor.ts` (history, selection, events).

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
| formatting | each property of each character is a register. Text typed into a stretch that someone else is formatting is formatted too |

A change carries the version it was made with (`after`), and waits until those changes have arrived.

## Grids

Cells are registers named by the identities of their row and column, and rows and columns are sequences, so a value lands in
its cell whoever inserts rows above it. References are harder: when a row comes in, `=A5` has to become `=A6`, everywhere, for
everyone, in any order of arrival.

- **References are sent in terms of the original document.** `A5` in a change means the row that was fifth in the document
  everyone started from. Rows and columns that came in later are named by identity, in a marked token inside the
  formula's text. The same goes for sheet names: the name a sheet had originally stands for that sheet.
- **What the document shows is derived**: the A1 text for the present rows, columns and sheet names. When one of these changes,
  every reference that is concerned is derived again. A range whose end is deleted shrinks to the next row that is there, a
  single cell that is deleted is `#REF!`. Since the original reference is remembered for as long as what is shown has lost
  something, undoing the deletion brings it back.
- Commands still return complete operations (the insertion, then `shiftReferences`), so that applying them to a plain document
  is right. In an editor most of the second part turns out to be true already and nothing is sent for it.

## What an application has to do

Give every participant the same original document, pass `editor.changes(since)` around, call `editor.merge`. Any transport
will do; order and duplicates do not matter. A server that keeps the original and the list of changes can admit someone new.
From time to time, when nobody is connected, it can write the document out and start over from that.

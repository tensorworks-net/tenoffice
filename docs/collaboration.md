# Collaboration

How several people edit one document, and how undo works. The code is `src/core/edit`:

| | |
| --- | --- |
| `editor.ts` | what an application uses: edits, undo, selection, events, and exchanging changes |
| `replica.ts` | one person's copy of a document, and what each kind of change does to it |
| `change.ts`, `translate.ts` | what is sent, and how it is made from operations |
| `names.ts` | what the things in a document are called, and where they are now |
| `history.ts`, `inbox.ts` | the changes that were taken in, and those that wait for others |
| `check.ts` | which changes are refused |
| `sequence.ts`, `elements.ts` | order, and what the elements of a sequence are in a value: characters, items, rows, columns |
| `state.ts`, `grids.ts` | what is remembered of the values that changes have gone to, and what an application gives for a grid |
| `carry-over.ts` | what someone did who was away while the history was shortened |
| `binary/` | changes as bytes |

What only workbooks need is in `src/sheets/edit`: `shared.ts`, `canonical.ts`, `axis.ts`, `cells.ts`, `texts.ts`, `fits.ts`.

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

What two people write at the same place is never mixed, forward or backward. `sequence.ts` keeps the tree that settles it.

## What a change says

`client` and `seq` say whose it is and which. `after` says which changes of others its maker has come to know since their
last one, and it waits until those have arrived; saying only what is new keeps a letter small however many people there
are. `start` counts what its maker has brought in so far, and gives everything in it an id. `time` is one more than that of
any change its maker knew, and settles which of two is the later.

## Which changes are refused

A change may be damaged, come from a program with a fault, or from someone who means harm. `merge` returns those it has
refused, each with a reason. Nothing of them is taken over, and the good ones that came with them are.

Everyone has to refuse the same ones, or their documents would differ. So whether a change is refused depends only on
itself and on the changes it builds on, never on what else has happened here. It has to be whole, to name only what its
maker could know, and to leave a text a text. The same is asked of what is done here: an operation that others would refuse
is an error. Two copies that have the same client number are found out when their changes meet.

A good change can still be nonsense: a number where the application needs a list. `EditorOptions.fits` can refuse that; it
is told the place (`['list', '*', 'name']`) and the value, and may go by nothing else. Workbooks use it for sheets, names,
grids and cells (`fits.ts`). Beyond that, `validate` and `repair` of the application say what is wrong with a document.

If a change was only damaged on its way, those that follow it wait, and `incomplete` is true. Asking someone for
`changes(editor.version)` brings it again. Two things `check.ts` cannot know. One is damage that leaves a change whole, such as
another letter: a transport or a store that may do that needs a checksum. The other is who really made a change: a server
has to see to it that people send only changes with their own client number.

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

- **Client numbers** are random by default, and that is best. One that has made changes must not be used again, unless by
  a copy that has all of them. Two tabs are two clients.
- **Saving** is keeping the original and `encodeChanges(editor.changes())`; opening is `new Editor(original, { changes })`. What
  can be undone is not saved. Those who come back later begin a new list of steps.
- **Carets** of others: `editor.keep(selection)` is plain data to be sent, `editor.restore` makes a selection of it. It follows
  its letters through all changes. It is undefined if what it was in is gone, or if its letters have not come yet.
- **Bytes**: changes are plain data that JSON can carry, except for the bytes of pictures that were put in. `encodeChanges` and
  `decodeChanges` (`core/edit/binary`, an entry point of its own) write them as bytes, pictures included. Pictures stay in the
  history, and in `media`, when putting them in is undone, for it may be redone.

## Shortening a history

Everything that was ever done stays in the history, for someone may still undo it or refer to it. Once in a while it can be
begun anew: write out the document as it is, choose a new `epoch` (any number that no client has), and let everybody open
that document with it and with new client numbers. What was deleted is gone then, and nothing from before can be undone.

Whoever was away and still has the old document cannot do harm: their changes are refused, for they do not know the new
epoch. To bring over what they did, someone has to have kept the old history. `carryOver(late, old, fresh)` makes one change
of it for the new one: `old` is a replica with the old history, `fresh` one of the document that was written out. If the old
history is gone, so are changes that nobody had heard of.

## What it costs

For two people who type into a document of 150,000 characters and hear of each other's letters at once:

| | |
| --- | --- |
| a letter, for who types it and who hears of it together | 0.2 ms |
| a letter sent by itself | 70 bytes |
| a letter in a saved history | 7 bytes, or 1 while nobody else is writing |
| opening a history of 100,000 letters | 2 to 4 s |
| memory for each letter in the history | 500 bytes |

So it is worth beginning anew once a history has some 100,000 changes. How long things take grows with how much there is to
do, also when several people write thousands of times at the very same place. `test/edit.speed.ts` measures it. A server
should still limit how much one person can send, for nothing here does.

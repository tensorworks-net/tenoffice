# Collaboration

How several people edit one document, and how undo works. The code is `src/core/edit`:

| | |
| --- | --- |
| `editor.ts`, `editing.ts` | what an application uses: edits, undo, selection, events; and for several, exchanging changes |
| `alone.ts`, `inverse.ts` | the same editing for somebody alone, of which a page has much less to load |
| `replica.ts` | one person's copy of a document, and what each kind of change does to it |
| `change.ts`, `translate.ts` | what is sent, and how it is made from operations |
| `typing.ts` | changes that are one more letter behind the one before, kept and sent as a stretch |
| `names.ts` | what the things in a document are called, and where they are now |
| `history.ts`, `known.ts`, `inbox.ts` | the changes that were taken in, what their makers knew, and those that wait for others |
| `check.ts` | which changes are refused |
| `sequence.ts`, `elements.ts` | order, and what the elements of a sequence are in a value: characters, items, rows, columns |
| `orders.ts`, `arrangement.ts` | the texts, lists and lines of a document that changes have gone to, and stretches of text that were moved |
| `state.ts`, `grids.ts` | what is remembered of the values that changes have gone to, and what an application gives for a grid |
| `taking-back.ts` | what is undone of something that others have gone on with |
| `pieces.ts` | a large edit as several changes, so that nobody has to wait long while one is taken in |
| `versions.ts` | the versions of a document, and what has changed from one to another, by whom |
| `carry-over.ts` | what someone did who was away while the history was shortened |
| `reuniting.ts` | putting right what comes of two who have worked apart |
| `binary/` | changes as bytes |
| `presence.ts` | who else is here, and what they have selected |

`src/collab` has what is around it, for an application with a server. It says nothing of how messages get there or where
things are stored:

| | |
| --- | --- |
| `room.ts` | the side of the server: takes changes, refuses, stores, tells the others |
| `link.ts` | the side of the browser: connects, keeps and sends what one writes, comes back after a day |
| `line.ts` | its connection, which is made again whenever it is lost |
| `connection.ts`, `storage.ts` | the two interfaces that an application fills in, each with one for memory |
| `indexed-db.ts` | the storage of a browser |
| `journal.ts`, `message.ts` | how a document and its changes are stored, and what is sent |
| `words.ts` | what a room and a link say to each other, and which versions of the library understand each other |
| `documents.ts`, `limits.ts` | how a document is stored, and who may undo what; how much one person may send and bring in |
| `portions.ts` | taking in a great deal without holding up the others |
| `moments.ts`, `eras.ts` | which versions there were, and looking at them |
| `seats.ts` | what each page keeps in the storage of a browser |
| `carry.ts` | what was written by somebody who was away while the history was begun anew, once or several times |

`examples/together` is all of it at work: a server without packages, and a page with two editors, for a document, a workbook or a
presentation.

What only workbooks need is in `src/sheets/edit`: `shared.ts`, `canonical.ts`, `marks.ts`, `ends.ts`, `axis.ts`, `cells.ts`, `places.ts`,
`carried.ts`, `apart.ts`, `texts.ts`, `fits.ts`.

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
  switches it on. Other people's later changes are not disturbed. An undoing is a change like any other, so it can be undone
  as well: the latest one that is itself in force counts. One undoes only one's own, unless the application says otherwise.
  What an editor does when others have gone on with what is undone is said below (What undoing takes back).

| | Concurrent changes |
| --- | --- |
| property | the latest wins: the one whose maker knew of the most changes, then the higher client |
| list, text | all insertions stay, in the same order for all; an element is there unless a deletion of it is on |
| moving in a list | the element is where the latest move that is on put it, once, and edits inside it follow it there |
| moving a stretch of text | it is where the latest move put it, once, and what others write, format or delete in it follows it there |
| formatting | each property of each character is a register. Text typed into a stretch that someone else is formatting is formatted too |
| cell | its content is a register, and so is each property of its format: one person's value and another's color are both there |
| sorting cells, moving rows | what somebody enters goes along with its row. Of two who sort the same rows the later one has their way |

What two people write at the same place is never mixed, forward or backward. `sequence.ts` keeps the tree that settles it.
When one replaces a word and another types after it, the replacement comes first. For example, replacing “red” with
“blue” while somebody adds “ flag” leaves “blue flag” in either delivery order. A replacement deletes the letter on
its left in the same change. Writers still break ties between two replacements or two additions by their client numbers.
This ordering is part of `OPERATIONS` version 4.

## What is moved

Within a list, what is moved stays what it is, and so does a stretch within a text: a paragraph that is dragged elsewhere or pushed up
with Alt+Shift+arrow, a chapter, paragraphs that are sorted. The operation is `{ path, move, count, to }` for both. In a text its letters keep
their places in the tree, and only a place is put in where they go (`arrangement.ts`); they are shown behind that, with all that comes
in among them later. Of two who move overlapping stretches at once the later one has all of theirs, the other one what is left.
Cutting and pasting is not moving: these are two commands, and nobody knows at the first what the second will be.

From one list or text to another (a shape into a group or onto another slide, a paragraph into a cell) it is taken out here and put in
there, as something new. What somebody else does to it at the same
moment, without having heard of the move yet, goes to the old one. It is not seen, though it is there again if the move is
undone. While people are connected that is a letter or two; it matters to those who work apart for a while.

That could be had for the items of lists, but not without a tree of what is in what, kept beside the sequences. Someone
moves group A into group B while someone else moves B into A. Each is fine by itself, and both together would leave the two
inside of each other and out of the document. The way out is known: go through all such moves in the order of their times
and leave out each that would put something into itself. But then whether a move counts depends on all the others, those of
other lists too. One that is undone, or comes late, can bring another one into force somewhere else in the document, and all
of them have to be gone through again. Everything that follows operations, from the selection to the tracked changes of Word
and the references of a workbook, would have to know one that takes from one place and gives to another. And it would not
help with a paragraph that goes into a cell: what `arrangement.ts` does holds within one tree, and there are two. So it is left as it is.

## What a change says

`client` and `seq` say whose it is and which. `after` says which changes of others its maker has come to know since their
last one, and it waits until those have arrived. Whoever knows a change knows all that its maker knew, so that is not said:
a document that a thousand people had open one after the other names a thousand times one, and not half a million times
somebody. The rest follows from that:

- What a change brings in is numbered, on from what its maker brought in before, and gets its id from there.
- Of two changes to the same thing the later counts: the one whose maker knew of more changes, or the higher client.

Nearly all changes are one more letter behind the one before. Such a run of them is kept and sent as one, the first change
with the letters that follow in `typed`, and in `heard` what its maker heard of between them. That is a way of writing it
down and nothing else. Each letter is a change of its own, with a number, that can be known, sent or undone by itself, and
nobody can tell from what comes of them how they were cut. A stretch ends where something else is done, and is divided when
a part of it is undone or somebody has only the first half of it.

## Which changes are refused

A change may be damaged, come from a program with a fault, or from someone who means harm. `merge` returns those it has
refused, each with a reason. Nothing of them is taken over, and the good ones that came with them are.

Everyone has to refuse the same ones, or their documents would differ. So whether a change is refused depends only on
itself and on the changes it builds on, never on what else has happened here. It has to be whole, to name only what its
maker could know, and to leave a text a text. The same is asked of what is done here: an operation that others would refuse
is an error. Two copies that have the same client number are found out when their changes meet.

All that is seen before anything is done, with one exception: what a change does inside of something that it brings in
itself. If that turns out to be wrong halfway, the document is made again from the whole history. So a server should turn
away whoever keeps sending changes that are refused.

A good change can still be nonsense: a number where the application needs a list. `EditorOptions.fits` can refuse that; it
is told the place (`['list', '*', 'name']`) and the value, and may go by nothing else. What letters and paragraphs look like
is at `props` and `paragraph` of their text. The value is undefined where something is taken away. That is also asked, at
`['list', '*']`, when items are deleted or moved, for a list that must not lose any. Each application has its own
(`fits.ts`). For Word and presentations that is a table of the whole model, put together from `src/core/edit/shapes`, where
texts, drawings, charts and themes are described once for all. A property of the model that is missing there does not compile,
and one that the table does not know is let through, for it may come from a later version. What something is (its `type`) cannot
be set alone, so a command that makes one thing into another sets all of it. Beyond that, `validate` and
`repair` say what is wrong with a document.

What would not be the same after JSON cannot be sent at all, so a command that puts it into a document throws: `undefined` in
a list, or NaN. Readers must not make it either, for it gets into other documents by copying; an item that says nothing is
`{}` or `null`, as the model has it. `test/fits.corpus.ts` asks both of real files: whether they fit, and can be sent.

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

**Sorting** puts what is in some cells into others. If it did that by writing them anew, somebody who enters a price at the same
moment would find it beside another article, and of two who sort at once each would have some cells, with some rows there twice
and others nowhere. So a content is known by the cell it was in at first, its home, and stays that whatever is sorted. Sorting
is a change of its own kind (`carry`), which only says which contents are to be where (`places.ts`). It is an exchange: what is
in the way goes to where the others came from. So everything is there once, whatever several people sort at the same time.
Commands say that with `carried` beside the cells that they give (`GridEdit`); for a workbook that nobody else is editing it
means nothing. Three commands do: sorting, removing duplicates, and moving rows, columns or cells to where nothing is.

- What a formula says of its own row it says of the one it is in now (`carried.ts`). Only one that is relative to other rows, such
  as a running balance, is written anew by whoever sorts, as Excel does it.
- Who deletes a row deletes what they saw in it, also if somebody else has sorted or moved it meanwhile and something else stands there now.
- What stays as it is: rows that are moved are new rows with the old contents. If two people move the same one at once, it is
  in one of the two places, and there is an empty row at the other. If one deletes an article, and another one sorts and then
  deletes the same article, both not having heard of the first, two rows are gone, and with the second whatever stands there. Between
  people who are connected that takes the same second. After days apart it is put right (Days apart, below).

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

## Who else is here

`Presence` sends where one is and knows where the others are. A sign is plain data: the client number, a time, the name and
color, and the selection as anchors (`editor.keep`). So it is at the same letters, cells or shapes for everybody, whatever
anybody does meanwhile, and what comes too late or twice says nothing. One is sent when something else is selected, at most ten
times a second, and every 15 seconds if nothing happens. While somebody writes, their caret is behind the last letter they
wrote. Everyone who has got the letter knows that, so nothing is sent for it.

Whoever closes the page says so, and whoever has not been heard of for 40 seconds is gone. If somebody has selected what is
gone, or what has not come yet, they stay where they were.

A stranger can send anything: a color is six digits, a name has an end, and what does not come to a selection of the
application is none (`isSelection`). `presence.others` has their selections as they are in the document now. To draw them:

| | selection | `isSelection` | what to draw |
| --- | --- | --- | --- |
| Word | a range of text, or drawings | `isTextSelection`, `isDrawingSelection`: either | `selectedRects`, `placeOf` (`word/input`) |
| sheets | ranges of cells, the active one, and by its path the sheet | `isSheetSelection` | `rangeRect`, `cellRect` (`sheets/layout`) |
| slides | text, shapes, cells of a table or whole slides. The path says which slide | `isTextSelection`, `isDrawingSelection`, `isCellSelection`, `isSlideSelection`: either | `selectionRects`, `caretAt`, `boundsOf` (`slides/layout`) |

## A room and its links

On the server a `Room` for each document, in each page a `Link`. Between them are messages (`message.ts`): bytes, whole and in
order, or the connection is closed. The application gives them a `Connection`, and has let in only whom it knows: `room.join(connection,
{ person, who, mayWrite })`.

A room stores and sends the document as the data that it is, not as a file. So everybody begins with exactly the same, whatever
their version of the library makes of a docx, and a page needs nothing that reads one. For workbooks `workbooks` of `sheets/edit`
says how that goes.

```
write ──▶ kept in the browser ──▶ room: judged ──▶ stored ──▶ confirmed to whoever wrote it
                                                          └──▶ told to the others
```

**What is confirmed when.** Nothing is told to anybody before it is stored, neither to the others nor to whoever wrote it.

| | what one can rely on | `link.state` |
| --- | --- | --- |
| written | is lost if the page dies in the next milliseconds | `unsaved > 0` |
| kept | is in the storage of the browser. The next page that opens the document there sends it, whatever becomes of this one | `unsaved > 0`, `isKept`, once `flush()` is done |
| confirmed | is in the storage of the server, as sure as `Storage.append` is. "Saved" | `unsaved === 0` |
| seen by others | was confirmed before | |

- **The server stops**, at any moment, killed or without power. What was being stored may be there, half of it, or not at all.
  A record has a length and a checksum, so half of one is cut off when the room is opened again. Nobody was told of it, and
  whoever wrote it sends it once more. What is there already is not taken twice. If what is damaged is not the end, it was not
  that: the room does not open, and leaves everything as it is.
- **Storing fails.** Then nobody knows what is in the storage, so the room closes (`closed` says why) and everybody comes
  back to one that is opened anew. There can only be one room for a document at a time: `claim` sees to it, and if there are
  several servers it has to hold between all of them.
- **The network is gone**, for a second or a day. One goes on writing, and closes and opens the page if one likes: the document
  is kept in the browser with everything that was done to it. `Link` tries again, first after a quarter of a second and at
  last twice a minute; `retry()` tries now, for when the browser says it is online. Then each tells the other how many changes of
  everyone it has, and gets the rest.
- **The page is closed in the middle of a word.** What was kept is sent by the next page in this browser. Call `flush()` when the
  page is hidden; there is no time for more when it is closed.
- **Two tabs of the same person** are like two people. Each has a seat in the storage of the browser (`claim`, which is a lock that
  the browser gives back when the page is gone, however that happened), and a client number that nobody has had before. As the room
  knows that both are the same person, each can undo what the other did with `editor.revert`, and what one did before closing the
  page can still be undone after opening it again.
- **Somebody is slow.** While `connection.isBusy` they are sent nothing, and then all of it once.
- **Something is refused.** Whoever sent it is told, and after twenty such changes has to go. `Link` refuses here what the room
  would refuse, so it happens only to those who use something else, or have brought in more than one person may. What they had
  written then goes to `lost`, and stays in the storage of the browser until the application has seen to it.

**Client numbers** belong to the person who first used them. The room takes a change only from that person, and tells everybody
whose number it is, with the first change made with it. `mayUndo` is asked by person: one's own always, and the server everything.

**The server edits as well**, with `room.editor`: to put something in, to correct what `repair` finds, to go back to a version.

For Visio, pass the starting drawing to `repair(current, start)` after merging edits. If two people deleted
the last two foreground pages independently, the server can add one blank page and share the repair.
A stencil containing only masters remains valid when it started without pages. `validate(current, start)`
checks the same rule.

**Beginning anew.** After half a million changes (`longest`), when nobody is there, the room begins a new history with the document as
it is (`shorten`). The old one is kept for thirty days (`keepFor`). Whoever comes back within that time gets what was done in it,
sees what is new in what they did themselves, and does it to the new document. After that it cannot be done any more, and `lost` gets
the document as they had it, to be saved as a file.

### Pages from yesterday

All who edit together have to come to the same document, so they need the same version: of the messages (`PROTOCOL`), of the
operations (`OPERATIONS`), and of what the application adds to it (`version`, which goes up when its `edit` or `mayUndo` changes).
The two of the library go up only when they have to, not with each release. A page and a room tell each other theirs before
anything else.

- **The page is older**, because it has been open since before the server was brought up to date: `link.state.mustReload`. One can
  go on writing, all of it is kept in the browser, and nothing is sent. The page that is loaded then sends it, and one can still undo it.
  When to load is up to the application: at once if nobody is writing, or with a button.
- **The page is newer**, for the servers are brought up to date one after the other: it tries again until they are.
- **The server is taken back** to an earlier version. What a later one has stored it does not touch, if the versions differ: the room
  does not open, and says why. In a browser it stays where it is until there is a page that can read it.

### Versions to look at

A room remembers a version every ten minutes for a day, every hour for a month and then every day, and each that was given a name
(`room.name`). There are only those at which something was different.

| | |
| --- | --- |
| which there were, since when the room keeps them | `await link.moments()`, with the time, the name and the epoch |
| the document as it was | `(await link.era(epoch)).at(version)`, or `editor.at(version)` in the present epoch |
| who has done what since then | `compare(editor.at(version), editor.at())`, and `link.personOf(by)` |
| back to it | `editor.revert(rangesBetween(version, editor.version))`: by the server, or by whoever may undo what others did |

A page has the whole history of the present epoch, so it needs nobody for that. An epoch that is over is read from the storage when
somebody asks for it, one at a time for each person, and nobody keeps it. One cannot go back to a version from there with
`revert`, but it is a document like any other: to be saved as a file, or to be put in the place of what there is.

### Those who mean harm

Whoever was let in may still send anything. `hostile.test.ts` has what we could think of, and `hostile.fuzz.test.ts` the rest.

- `join` and all that follows from it never throws. The worst that can happen to a guest is that the connection is closed.
- **Nobody acts for somebody else.** A client number belongs to whom it was first seen with, also if that was only in a sign.
- **Nobody keeps the others from working.** What somebody sends and brings in, what is fetched for them and the time it takes are
  taken from an allowance that grows again (`atOnce`, `perSecond`). Whoever has used it up is told to wait, and `Link` does.
  What comes from one person is taken in a few changes at a time, 20 ms or one change, and then it is the turn of others.
- **No change is large.** What a command does to more than a thousand cells, pieces of text or items is several changes
  (`pieces.ts`), and a room refuses one that should have been. A message may have 64 MB (`message`) and a change three million values
  (`things`); whoever sends more is told that it is refused, and `Link` sets it aside for the application (`lost`).
- **There is an end to the memory.** What the changes of one person take is counted, too high rather than too low, and there is no more
  than `inAll` of it, 512 MB: 200,000 cells are about half of that. So a room takes no more than twice the document, that for each
  person who is ever let in, and what is in a message while it is looked at. Once somebody has used half of it the history is begun
  anew when nobody is there, and it counts from zero.

One thing is left: a change that somebody has forged, so that it looks right and fails halfway, makes the room do the whole history
once more, two seconds for a million changes. It counts against them, so they can do it about every ten seconds. Only a process for
each room helps the other rooms against that.

The other way round, a page looks at all that a server says before it does anything with it. If it makes no sense, it connects
again; if it does not go with what is here, it asks for everything anew. What was written here is the last to go: it counts as
stored only if the room says so in as many words, and stays in the browser until then. That holds for a server that was set back to
the backup of last week, too: whoever still has what is missing sends what they wrote themselves, and gets rid of the rest.
Against a server that says what makes sense and is not true nobody can do anything. It has the documents.

### What a server has to do itself

- [ ] **Signing in.** `person` is who the session says it is, never what is in the address or a message, and always the same id for one
      person. Look at `Origin` when a connection is opened, or pages of others could open one with the cookies of yours.
- [ ] **Whether they may** read this document, and write: before `join`, with `mayWrite`. A room does not find out that somebody may
      no longer. Close their connections then.
- [ ] **One room for a document**, over all servers: `Storage.claim` has to hold between them, and to be given back when one dies.
      Send all who want a document to the same.
- [ ] **A storage that stores.** `append` is done when it is on the disk (`fsync`), not before.
- [ ] **How much comes in at all**: connections for each person and address, the size of a message before all of it is in the memory
      (a little more than `limits.message`), and how many rooms are open. Close those in which nobody is.
- [ ] **`isBusy`**, from what waits to be sent (`bufferedAmount` of a WebSocket): or what one slow guest does not fetch piles up.
- [ ] **A process for the rooms**, apart from what else the server does, with an end to its memory and something that starts it again.
      It may be killed at any time.
- [ ] **`room.closed`**: if that has an error, write it down, and open the room anew for the next who comes.
- [ ] **Backups** of the whole storage of a document at one moment. After restoring one call `shorten` before anybody comes in, or
      the server gives numbers to its own changes that some have seen on others.
- [ ] **Bringing it up to date**: the server first or the pages first, either will do. Show those with `mustReload` that they have to
      load the page.
- [ ] **Signing out** deletes the storage of the browser, whose name has the document and the person in it. Before that, ask if there is something `unsaved`.
- [ ] **`lost`**: give people their document as a file.

A connection over HTTP takes one of the six that a browser opens to a server. With HTTP/2 there are as many as one likes, and
with a WebSocket it does not matter.

## Days apart

Merging sees to it that all have the same document and that nothing is lost. After a flight on which one has made two thousand edits, while
ten others made five thousand, that is not all a person would call right. `editor.reunite(known)` looks at what has come of it, `known`
being the version that both had, and corrects what neither side meant (`reuniting.ts`, for sheets `apart.ts`). `Link` does so whenever
somebody comes back with changes of their own, and `carry` when the history was begun anew meanwhile. It is an ordinary edit of whoever
comes back: one step to undo, and nothing that the others have to know of.

| One of them | and the other | what comes of it |
| --- | --- | --- |
| deletes a paragraph | writes in it | what was written is a paragraph of its own, and does not stick to the next one |
| writes a paragraph behind another | does so too, behind the same | two paragraphs, each whole, one after the other |
| writes entries in the next empty rows of a sheet | does so too | the rows of whoever comes back are put below, whole |
| sorts a sheet, or moves rows | deletes some of them, or enters something | every row is whole, there once, and those that were deleted are gone |
| deletes a slide | puts a shape on it | the slide is gone, and the shape with it, unless the deletion is undone |
| replaces a word | replaces the same word | both words stand there: nobody can know which one is meant |

`test/apart.test.ts` does that at random with plausible work in all three applications (chapters moved, sheets sorted, slides copied), and
looks whether a person would find words glued together, paragraphs or rows that are there twice, torn or empty. With 200 edits against
500, in 40 rounds for sheets and 30 for texts and for slides, nothing of the kind was left but two words where both had replaced the same
one. With 800 against 2,000 in a sheet one round of six had one empty row: somebody had sorted content away from a row that was new.

2,000 edits against 5,000 (`test/apart.speed.ts`, on a server that had 24 other things to do, so half of it is to be expected elsewhere):

| | text | sheet | slides |
| --- | --- | --- | --- |
| what the one and the others send | 58 KB, 146 KB | 218 KB, 776 KB | 81 KB, 203 KB |
| whoever comes back takes in what the others did | 1.3 s | 2.5 s | 0.6 s |
| and puts right what does not fit | 0.07 s | 2.2 s | 0.03 s |
| the room takes in theirs | 1.1 s, in slices | 2.3 s, in slices | 0.2 s |

Open:

- [ ] 150 rounds of `test/apart.test.ts` from `SEED=614000` on found one order lost (614123: Bob moved it while Cathy deleted it, it stayed, and
      whoever came back deleted it after all). That is corrected, and that round is right now; the other rounds have not been run again since.
- [ ] An empty row that is left when somebody has sorted content away from a row that was new.
- [ ] A row that one moves while another one deletes it leaves an empty row where it was moved to, until somebody comes back from days apart.
- [ ] Undoing has not been compared with Google Docs and Word row by row.

## Without a room

`core/edit` can be had alone. Give every participant the same original document, pass `editor.changes(since)` around, call
`editor.merge`. Any transport will do; order and duplicates do not matter. A server that keeps the original and the list of
changes can admit someone new. Everybody has to have the same version of the library, see "Pages from yesterday".

- **Client numbers** are random by default, and that is best. One that has made changes must not be used again, unless by
  a copy that has all of them. Two tabs are two clients.
- **Saving** is keeping the original and `encodeChanges(editor.changes())`; opening is `new Editor(original, { changes })`.
- **Undoing after coming back**: `editor.session` is plain data, to be kept for the one person beside the history and given to
  the next editor (`{ changes, session }`). It goes on with the same client number if all changes made with it are there, and
  else takes a new one. Then the old steps are those of somebody else, and can only be undone if `mayUndo` allows it. Only
  one tab at a time may go on from a session, or two would make changes with the same number.
- **Carets** of others: `editor.keep(selection)` is plain data to be sent, `editor.restore` makes a selection of it. It follows
  its letters through all changes. It is undefined if what it was in is gone, or if its letters have not come yet.
- **Bytes**: changes are plain data that JSON can carry, except for the bytes of pictures that were put in. `encodeChanges` and
  `decodeChanges` (`core/edit/binary`, an entry point of its own) write them as bytes, pictures included. Pictures stay in the
  history, and in `media`, when putting them in is undone, for it may be redone.

## What undoing takes back

My undo takes back what I did, and nothing that others have done since, also if that is inside of what I made. Below, I do
something, others go on, and then I undo. `test/undo.test.ts` has a test for each row, in every application that has such a thing.

| | What is undone |
| --- | --- |
| I write, they write in the middle of it | my letters go, theirs stay |
| I write, they delete some of it | the rest goes too. Redone, only the rest is there |
| I delete a paragraph, a row, a slide or a sheet while they write in it | it is back, with what they wrote |
| I put in a table, a slide, a shape or a sheet, they write in it | it stays, for their work is in it, and what I did before that is undone instead |
| the same, but they have only looked at it, or deleted what they wrote | it goes |
| I comment on something, they answer | the comment stays, with the answer |
| I put in several things at once, they write in one of them | that one stays, the others go. Redone, all are there again |
| I put in a column of a table, they write in one of its cells | the column stays as a whole |
| I group drawings, or make a table of some text, they write in it | it stays a group, or a table: taken apart, their letters would be nowhere |
| I set something, they set it to something else | it stays as they set it, and what I did before that is undone instead |
| I format something, they write in the middle of it | the formatting goes, of their letters as well: they have not asked for it |
| I move something, they write in it | it is back in its old place, with what they wrote |
| I move something, they move it elsewhere | it stays where they moved it |
| I replace a word, they replace mine | theirs stays, and the old word does not come back beside it |
| I replace all of something, they change one of them | all others are back, theirs stays |
| I sort, they change one of the values | all is in the old order, and the value is with what it belongs to |

One thing one may not expect: text that is dragged into another text, such as a cell, or cut and pasted, is taken out here and put in
there, so what others write in it stays at the new place when that is undone. The table says what we take a person to expect. It has not
been compared with Google Docs and Word by trying each row there.

How: `Replica.undo` switches the changes of a step off, as `toggle` does. If something that the step brought in holds work of
others (letters or things that are still there, a value that is in force, an answer), `taking-back.ts` leaves the step on and
deletes the rest of what it brought in, as somebody would by hand. So nobody else has to know of this, and there is nothing new
in what is sent. Redoing takes that deletion back.

## Undoing what others did, and versions

`EditorOptions.mayUndo(who, whose)` says whether one client may undo what another has done. Like `fits` it has to be the same
for everyone and always, for they all refuse what it does not allow. It is told client numbers and nothing else, so an
application that needs to know who that is hands out the numbers: those of a server, or one for each visit of a person from
which the person can be told. Where everybody may do it, it is `() => true`.

| | |
| --- | --- |
| everything that X did | `editor.revert(rangesBetween({}, editor.version, x))` |
| back to the version of yesterday | `editor.revert(rangesBetween(yesterday, editor.version))` |

Both are a step that can be undone. What others are doing at the same moment stays, for it is not among the changes that are
named. Nobody escapes that by undoing their own undoing over and over: how deep that may go is limited for one's own changes
only. Files in `media` stay, for others may have come to use them.

A version is how many changes of each client there were, so any that was written down can be made again. `remember` keeps
a list of moments, which are a time, a version and perhaps a name: one every ten minutes, and each that has a name.
`editor.at(version)` is the document as it was, to be looked at. `compare(editor.at(yesterday), editor.at())` says what is
different and who did it: what came in, went, was moved, formatted or set, and which cells of a sheet. It goes by the
identity of things and does not compare texts, so nothing in it is guessed. `markUp` makes operations of that which show it
in the texts of a document, with what was deleted back in its place. How that looks is up to the application, which can
also have it look like changes that Word tracks (`inserted`, `deleted`).

## Beginning a history anew

Everything that was ever done stays in the history, for someone may still undo it or refer to it. Once in a while it can be
begun anew: take the document as it is, choose a new `epoch` (any number that no client has), and let everybody begin
with that document and it and with new client numbers. What was deleted is gone then, and nothing from before can be undone.

Whoever was away and still has the old document cannot do harm: their changes are refused, for they do not know the new
epoch. To bring over what they did, someone has to have kept the old history. `carryOver(late, old, fresh)` makes changes for the
new one of it, one step to undo: `old` is a replica with the old history, `fresh` one of the document that was written out. If the
old history is gone, so are changes that nobody had heard of. Rows that they had sorted come over as cells with other contents.

## What a page has to load

Whoever only looks loads none of this. Whoever edits alone should not notice that others could join in, so all that is only for
several is in what `editAlone` does not touch:

| | KB, compressed |
| --- | --- |
| `editAlone`, for any data | 5.5 |
| `editDocumentAlone`, and a command on the look of text | 30 |
| `editWorkbookAlone`, and one on the font of cells | 45 |
| `editPresentationAlone`, and one on the look of text | 33 |
| more for `editDocument`, `editWorkbook`, `editPresentation` | 25, 34, 22 |
| and for a `Link` with the storage of a browser | 11 |

The aim is that somebody alone loads no more than 6 KB of editor, whatever is added for several, and that these find what they need
in 50. `test/alone.size.test.ts` sees to the first. A page that has both keeps the second in a file of its own:

```ts
// shared.ts
export { Link, indexedDbStorage } from '@tensorworks-net/tenoffice/collab';
export { editDocument } from '@tensorworks-net/tenoffice/word/edit';

// the page
const { Link, indexedDbStorage, editDocument } = await import('./shared.ts'); // when somebody shares the document
```

That is enough for Vite and Rollup. esbuild (0.28) puts what two parts of a page have from the same entry point into one that both
load, needed or not. Both kinds of editor are an `Editing`: commands, input and views need not know which it is.

## What it costs

For two people who type into a document of 150,000 characters and hear of each other's letters at once:

| | |
| --- | --- |
| a letter, for who types it and who hears of it together | 0.2 ms |
| a letter sent by itself | 55 bytes |
| a letter in a saved history | 3 bytes, or 1 while nobody else is writing |
| each time somebody opens the document and writes something | 40 bytes more |
| opening a history of 100,000 letters | 0.2 to 0.5 s, or 0.03 s if they were written apart |
| memory for each letter in the history | 40 bytes, or 1 |

A million changes that twenty people made in a hundred days, words here and there in a document of 2000 paragraphs, some of them
made bold, with a thousand client numbers (`test/room.speed.ts`). That is twice as long as a room lets it get:

| | time of the processor | memory |
| --- | --- | --- |
| stored, as they came in and after the room was closed | | 4.6 MB, 1.4 MB |
| the server opens the room | 2.0 s | 50 MB |
| somebody comes in: both sides | 2.6 s | 60 MB in the page |
| which versions there were: about a thousand | 0.06 s | 1 MB |
| the document as it was yesterday, or fifty days ago | 1.9 s, 0.8 s | 22 MB while one looks at it, 10 MB |
| what is different since then, and by whom | 0.15 s | 1 MB |
| going back to yesterday, or fifty days | 0.1 s, 0.3 s | |
| an epoch that is over, fetched and opened: both sides | 2.7 s | 57 MB in the page, none in the room afterwards |

So it is worth beginning anew once a history has a million letters, or some hundred thousand changes of other kinds, which
take 0.02 ms each to open. How long things take grows with how much there is to do, also when several people write thousands
of times at the very same place. `test/edit.speed.ts` measures it. A server without a room should still limit how much one
person can send, for nothing in `core/edit` does.

50 people who write in a document of 296 pages, together 249 letters a second, with the server and the connections of
`examples/together`, everything on one machine of 12 processors (`test/together.speed.ts`):

| | |
| --- | --- |
| the server, for each letter | 1.0 ms, or 26 % of a processor for all of them. Most of it is sending |
| a browser, for each letter of anybody | 0.23 ms, or 6 % of a processor |
| a browser that shows a page in the middle, with the carets on it | 43 % of a processor, 19 drawings a second of 17 ms. Most of it is the layout of the pages before it that have changed |
| sent by each | 400 bytes a second, 80 for a letter |
| sent to each | 15.6 KB a second, 63 for a letter |
| stored | 63 bytes for a letter, and 3 after 20,000 messages or when the room is opened again |

Until somebody else has a letter it takes 72 ms, and with 95 of 100 no longer than 148. 25 of these it waits for the next message of
whoever wrote it, for there is one every 50 ms (`every`), and up to 50. Then the room collects what comes for as long as that, and
stores it, which takes 1.4 ms or, once in a while, 27. To take it in takes 1.5 ms. A smaller `every` makes all of that shorter
and the server busier.

**One large edit** is many changes, one step to undo, and the room answers others between any two of them; so does a page that takes it
in. Ann types while Bob does something large, and Cathy looks on (`test/huge.speed.ts`, on a server that had 24 other things to do), in
milliseconds:

| What Bob does | Ann's longest letter until Cathy has it, half of them within | longest block of the room | longest frame of Ann's page, of Cathy's |
| --- | --- | --- | --- |
| nothing | 216, 37 | 23 | 24, 18 |
| pastes 300 pages | 630, 68 | 33 | 74, 73 |
| replaces every "the" in them | 2,119, 124 | 109 | 102, 78 |
| makes all of it bold | 734, 54 | 126 | 137, 132 |
| pastes 50,000 cells | 713, 105 | 56 | 134, 132 |
| sorts 50,000 cells | 1,158, 100 | 82 | 164, 88 |
| pastes 200,000 cells | 799, 145 | 19 | 144, 18 |
| pastes 100 slides | 58, 17 | 53 | 44, 30 |

On a quieter server the letters beside 300 pages took 353 ms at most and half of them 29. So a letter usually keeps within the 100 ms, and
the one that meets the largest piece does not: it waits for the message before it, for the disk (`fsync`), and for whatever else the machine does.
The room itself is never busy for longer than about a tenth of a second.

# tenoffice

Word documents, workbooks, presentations and Visio's drawings in the browser and in Node: open them, show them, edit
them, also several people at once, and save them again. TypeScript without dependencies. It is a library, not an
application: the engines come without toolbars or dialogs, and `ui` has some for those who want them.

```
npm install @tensorworks-net/tenoffice
```

## Open and show

```ts
import { pagesOf, read } from '@tensorworks-net/tenoffice';
import { canvasFonts } from '@tensorworks-net/tenoffice/core/fonts';
import { showPage } from '@tensorworks-net/tenoffice/core/paint';

const file = await fetch('/report.docx');
const report = await read(new Uint8Array(await file.arrayBuffer()), { name: 'report.docx' });
const fonts = canvasFonts();
for (const page of await pagesOf(report, { fonts })) {
  const canvas = document.body.appendChild(document.createElement('canvas'));
  await showPage(canvas, page, { media: report.media, fonts });
}
```

`read` opens docx, xlsx, pptx, vsdx, excalidraw, doc, xls, ppt, xlsb, odt, ods, odp, rtf, html, csv, epub, Pages, Numbers, Lotus 1-2-3, Quattro Pro and more, and says in `kind` what it was.
Only the code for that is loaded. With `canvasFonts` a document has the fonts that a computer has. For it to look the same
everywhere, put fonts on your server and use `webFonts` of `core/fonts/web`.

## Make

```ts
import { createDocument, heading, paragraph, run, table, write } from '@tensorworks-net/tenoffice/word';

const offer = createDocument([
  heading(1, 'Twelve oak chairs'),
  paragraph(['They will be ready on ', run('February 26', { bold: true }), '.']),
  table([['Chair', 'Price'], ['With arms', '€ 420'], ['Without', '€ 360']]),
]);
const docx: Uint8Array = await write(offer, 'docx');       // or odt, rtf, doc, html, md…
```

`createWorkbook` of `sheets`, `createPresentation` of `slides` and `createDrawing` of `visio` are the same for the others.
[examples](examples) has letters, invoices, reports, budgets and slides.

## Edit

A document is plain data and never changes. A command says what is to be done, an editor does it and remembers how to undo it.

```ts
import { createDocument, plainText } from '@tensorworks-net/tenoffice/word';
import { editDocument, select, toggleText, typeText } from '@tensorworks-net/tenoffice/word/edit';

const editor = editDocument(createDocument('Dear Ms. Brook,'));
editor.on(({ document }) => console.log(plainText(document.body)));

const typed = typeText(editor.document, select(['body'], 5, 8), 'Mrs.');
editor.apply(typed.ops, { selection: typed.selection });
editor.apply(toggleText(editor.document, select(['body'], 0, 4), 'bold').ops);
editor.undo();
```

`editDocumentAlone` is the same for a document that nobody else is editing at that moment, and much less to load.

For keys, the pointer, input methods and the clipboard there are `word/input`, `sheets/input` and `slides/input`, which turn what
happens in the browser into these commands. [examples/svelte](examples/svelte) is a page on which you can open any file of yours, work in it, take
back what you did, save it in any format and open a second window on it, on a phone as well. Pages of text, a sheet and a slide are components of
about a hundred lines each, and [open.ts](examples/svelte/src/components/open.ts) loads what a file takes. To start it:

```sh
cd examples/svelte && npm start
```

## Together

```ts
import { createDocument, plainText } from '@tensorworks-net/tenoffice/word';
import { editDocument, select, typeText } from '@tensorworks-net/tenoffice/word/edit';

const start = createDocument('one two'), ann = editDocument(start), bob = editDocument(start);
ann.apply(typeText(ann.document, select(['body'], 0), 'zero ').ops);
bob.apply(typeText(bob.document, select(['body'], 7), ' three').ops);

const fromAnn = ann.changes(bob.version), fromBob = bob.changes(ann.version);       // plain data, to be sent as you like
bob.merge(fromAnn);
ann.merge(fromBob);
console.log(plainText(ann.document.body), '=', plainText(bob.document.body));       // zero one two three
```

Whoever has the same changes has the same document, in whatever order they came. No server has to decide anything.
`collab` has what goes around that: a room on the server, and in every page a link to it that also works offline.
[docs/collaboration.md](docs/collaboration.md) says how to keep the changes and how to show where the others are.

## Save

```ts
import { write } from '@tensorworks-net/tenoffice';
import { fileFonts, readFonts } from '@tensorworks-net/tenoffice/core/fonts/files';
import { createWorkbook } from '@tensorworks-net/tenoffice/sheets';

const orders = createWorkbook({ sheets: [{ name: 'Orders', rows: [['Chair', 12, 420], ['Table', 1, 1900]] }] });
const xlsx: Uint8Array = await write(orders, 'xlsx');
const font = await fetch('/fonts/Carlito-Regular.ttf'), fonts = fileFonts(readFonts(new Uint8Array(await font.arrayBuffer())));
const pdf: Uint8Array = await write(orders, 'pdf', { fonts });
```

A PDF can have a password, fields to fill in, comments, files inside, or only some of the pages: `WritePdfOptions` has a line on each.
Its `fonts` may also be what `webFonts` gives, and then those that are needed are loaded.
`print(orders, { fonts })` opens the browser's dialog, with every page on a sheet of its size. `picture(orders, { fonts, type: 'svg' })`
gives the first page as PNG, JPEG, WebP or SVG, and with `drawings: [id]` a chart or some shapes.

A large file takes seconds to open. `worker` does it beside the page: `serve()` in a worker of yours, and on the page
`officeIn(worker)`, which has the same `read` and `write`. With `keepFor` and `keptIn` the worker keeps the document that is edited on
the page and hears of every change, so that saving it takes no time there, and nothing is lost if the page is closed first.

## What there is

Every directory of `src` with an `index.ts` can be imported, and says at the top of that file what is in it. The sizes are
those a browser has to load, compressed, for each alone; what several of them need is loaded once.

| `@tensorworks-net/tenoffice…` | KB | |
| --- | --- | --- |
| (the package itself) | 13 | open, save, print and show pages of anything. The rest is loaded for what a file turns out to be |
| `/word`, `/sheets`, `/slides` | 105, 100, 89 | open, make and save one kind of document |
| `/word/layout` | 162 | pages of a document, and what is where on them |
| `/word/edit` | 114 | commands on text. Those on tables, pictures, fields, pages and versions are in `/word/edit/…` |
| `/word/input` | 219 | keyboard, pointer, input methods, clipboard and scrolling. Includes 162 KB for `/word/layout`, shared with document display |
| `/sheets/layout` | 190 | the window of a sheet, and its pages on paper |
| `/sheets/edit` | 314 | commands on cells, rows, tables, charts and pivot tables |
| `/sheets/input` | 116 | keys, writing in cells, pointer and clipboard |
| `/sheets/formula` | 80 | calculates. Functions are loaded as they are needed |
| `/slides/layout` | 114 | slides as pictures, and what is where on them |
| `/slides/edit` | 126 | commands on slides, designs and animations. Those on shapes are in `/core/drawing/edit` |
| `/slides/input` | 198 | keys, pointer and clipboard on a slide. `/slides/input/overview` lists the slides |
| `/slides/show` | 139 | plays a presentation, with transitions and animations |
| `/visio`, `/visio/layout`, `/visio/edit` | 145, 201, 228 | drawings of Visio and Excalidraw: files, pages as pictures, and commands on shapes, their cells and the lines between them |
| `/visio/input` | 295 | keys, pointer and clipboard on a drawing |
| `/visio/stencils` | 1 | libraries of ready shapes: flowcharts, networks, floor plans, UML and more. Each is loaded as it is opened |
| `/ui` | 1 | opens a document of any kind to work in, with the one of these that it takes |
| `/ui/word`, `/ui/sheets`, `/ui/slides`, `/ui/visio` | 239, 252, 168, 273 | each kind of document with toolbars around it, to work in. It is seen with that, and what edits it comes after |
| `/worker` | 8 | opens and saves in a worker, or keeps there what is edited on the page |
| `/collab` | 45 | a room for a document on your server, and the link to it in every page |
| `/core/paint` | 24 | draws pages on a canvas or as SVG |
| `/core/paint/pdf` | 58 | writes them as PDF |
| `/core/paint/print`, `/core/paint/picture` | 40, 41 | prints them from a browser, makes pictures of them or of some shapes |
| `/core/fonts`, `/core/fonts/web` | 93, 56 | the fonts of the computer, or those of your server |
| `/core/access` | 12 | what a page says, for screen readers and the browser's search |
| `/core/edit` | 34 | the editor below the three, for data of your own |

Nothing happens on import, and nothing asks for a window or a document before it is used, so all of it can be imported on a
server and in a worker. In a bundler `import()` makes chunks of the parts that are loaded later. For Vite put
`optimizeDeps: { exclude: ['@tensorworks-net/tenoffice'] }` into its configuration, or while you develop it loads the page
again whenever it comes to a part of the package that it has not seen yet, and `worker: { format: 'es' }` if you use `worker`.

## With an interface

`ui` has what people know from office programs, in plain elements without a framework: toolbars, menus, dialogs, panels. The engine
does not know of it, so use all of it, or parts, or one of your own.

```ts
import { openWord } from '@tensorworks-net/tenoffice/ui/word';

const ui = await openWord(element, await read(bytes), {
  toolbars: kept,                          // as somebody arranged them, or yours: they are plain data
  onToolbars: (toolbars) => keep(toolbars),
  controls: [{ id: 'send', label: 'Send', icon: '<path>', group: 'File', run: (ui) => send(ui.document) }],
  onChange: () => save(),
});
ui.document;                               // as it is now
ui.page = 3;                               // goes to a page or a slide, and `page: 3` above opens it there
await write(await ui.toSave());            // and with the results of a workbook's formulas
ui.stop();
```

Its menu also downloads the document in another format and prints it. In a frame that may do neither, or where you want the files yourself,
give `onFile` and `onPrint`: they get the bytes, for the printer as a PDF. `onLink` opens what a link leads to, and `prepareWord()`
fetches ahead what an open document needs, as when the pointer is over the button that opens one. Given an element out of sight, it also opens
and closes an empty document there, after which the first real one comes at once.

`openSheets`, `openSlides` and `openVisio` are the same for the others, and `openOffice` of `ui` opens whatever it is given. The element needs a height.
When reopening a document with a saved history, pass the original and `{ changes }`. The editor merges this iterable of changes before
the first layout, so it chooses the pages, cells and fonts of the saved document. Send later changes to `ui.editor.merge` as usual.
`examples/office` is an office program in one page, with new files, files of the computer, and saving.

## What it cannot do

- The user interface (`ui`) is new. It cannot select several sheets at once yet, or show what others have selected, but in drawings.
- It has no fonts with it, and none of Microsoft's are free. Without them a document has others of the same widths, if there are any.
- Macros are kept in a file and never run. Data from elsewhere, queries and links between workbooks, stay as they were saved.
- docx, xlsx and pptx keep what we do not know. In the older formats and in OpenDocument it is lost, and `onWarning` says what.
- [docs/checklist](docs/checklist) has each format, element by element, with what is missing.

## More

- [docs/architecture.md](docs/architecture.md): how it is put together
- [docs/development.md](docs/development.md): how to work on it. In this tree examples are started with
  `node --conditions=source examples/word/letter.ts`; where the package is installed, without the condition.

MIT license.

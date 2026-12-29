// An office program in one page, without a framework or a server behind it: new files, files of the computer, and saving them again.
//
//   npx esbuild examples/office/page.ts --bundle --splitting --format=esm --conditions=source --outdir=examples/office --servedir=examples/office
//
// Then http://localhost:8000. With `--minify` and without `--servedir` that makes the files for any server that has files.
import { read, write, type AnyDocument } from '@tensorworks-net/tenoffice';
import { openOffice, type OfficeUi, type Toolbars } from '@tensorworks-net/tenoffice/ui';

const host = document.querySelector('main')!, title = document.querySelector('#name')!;
type Kind = AnyDocument['kind'];
const NEW = {
  word: async () => ['Document.docx', (await import('@tensorworks-net/tenoffice/word')).createDocument([])],
  sheets: async () => ['Spreadsheet.xlsx', (await import('@tensorworks-net/tenoffice/sheets')).createWorkbook({ sheets: [{ name: 'Sheet1' }] })],
  slides: async () => ['Slideshow.pptx', (await import('@tensorworks-net/tenoffice/slides')).createPresentation({ slides: [{ layout: 'Title Slide', title: '', content: '' }] })],
  visio: async () => ['Drawing.vsdx', (await import('@tensorworks-net/tenoffice/visio')).createDrawing()],
} as const satisfies Record<Kind, () => Promise<readonly [string, AnyDocument]>>;
const SAVED: Record<Kind, string> = { word: 'docx', sheets: 'xlsx', slides: 'pptx', visio: 'vsdx' };

let ui: OfficeUi | undefined, name = '', isSaved = true;

async function show(called: string, file: AnyDocument): Promise<void> {
  if (!isSaved && !confirm(`${name} is not saved. Go on without it?`)) return;
  ui?.stop();
  [name, isSaved] = [called, true];
  title.textContent = name;
  // Toolbars stay as they were arranged, for each kind.
  const kept = localStorage.getItem(`toolbars-${file.kind}`), toolbars = kept ? JSON.parse(kept) as Toolbars : undefined;
  const mine = { ...(toolbars && { toolbars }), onToolbars: (now: Toolbars) => { localStorage.setItem(`toolbars-${file.kind}`, JSON.stringify(now)); } };
  ui = await openOffice(host, file, { fileName: name.replace(/\.[^.]*$/, ''), onChange: () => { isSaved = false; title.textContent = `${name} •`; }, [file.kind]: mine });
  ui.focus();
}

async function save(): Promise<void> {
  if (!ui) return;
  const file: AnyDocument = await ui.toSave(), link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([await write(file)]));
  link.download = `${name.replace(/\.[^.]*$/, '')}.${SAVED[file.kind]}`;
  link.click();
  setTimeout(() => { URL.revokeObjectURL(link.href); }, 10_000);
  isSaved = true;
  title.textContent = name = link.download;
}

for (const button of document.querySelectorAll<HTMLElement>('[data-new]')) button.addEventListener('click', () => { void NEW[button.dataset['new'] as Kind]().then(([called, file]) => show(called, file)); });
document.querySelector('#save')!.addEventListener('click', () => { void save(); });
document.querySelector('#open')!.addEventListener('click', () => {
  const input = document.createElement('input');
  input.type = 'file';
  input.addEventListener('change', () => {
    const [file] = input.files ?? [];
    if (file) void file.arrayBuffer().then((bytes) => read(new Uint8Array(bytes), { name: file.name })).then((opened) => show(file.name, opened)).catch((error: unknown) => { alert(error instanceof Error ? error.message : 'This file cannot be opened.'); });
  });
  input.click();
});
addEventListener('keydown', (event) => { if ((event.ctrlKey || event.metaKey) && event.key === 's') { event.preventDefault(); void save(); } });
addEventListener('beforeunload', (event) => { if (!isSaved) event.preventDefault(); });
void NEW.word().then(([called, file]) => show(called, file));

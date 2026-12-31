// The document as a file of another kind, and on paper: the same for all three applications. This is only what the menu shows. What
// makes a file or pages of it is loaded when somebody asks for that.
import type { AnyDocument } from '../../index.ts';
import type { WebFonts } from '../../core/fonts/web.ts';
import { chooseFile } from '../drawing/controls.ts';
import type { Control } from '../kit/control.ts';
import type { Kit } from '../kit/flyout.ts';
import { download, print } from '../kit/icons/base.ts';
import type { FileOptions } from '../kit/shell.ts';
import type { OtherFile } from './open.ts';

export interface FileUi {
  readonly kit: Kit;
  readonly options: FileOptions;
  readonly document: AnyDocument;
  readonly view: { readonly web: WebFonts };
  readonly index?: number;                 // of the sheet or the slide that is seen, from 0
  toSave(): Promise<AnyDocument>;
}

export const FILE_CONTROLS: readonly Control<FileUi>[] = [
  { id: 'download', label: 'Download as', icon: download, kind: 'menu', group: 'File', words: 'export save pdf', entries: async (ui) => (await import('./save.ts')).downloads(ui) },
  { id: 'print', label: 'Print', icon: print, group: 'File', keys: 'Mod+P', words: 'paper printer', run: async (ui) => (await import('./save.ts')).printOf(ui) },
];

const ACCEPTED = {
  word: '.docx,.docm,.dotx,.doc,.odt,.fodt,.rtf,.html,.htm,.md,.txt,.pages',
  sheets: '.xlsx,.xlsm,.xlsb,.xls,.ods,.fods,.csv,.tsv,.numbers',
} as const;

// Another file, for something to be done with it here. The window for that is opened first and at once, for browsers want it to come
// from a press; what reads the file is loaded while somebody looks for it.
export async function chooseOther<K extends keyof typeof ACCEPTED>(kit: Kit, kind: K): Promise<OtherFile<K> | undefined> {
  const [file, { openOther }] = await Promise.all([chooseFile(ACCEPTED[kind]), import('./open.ts')]);
  return file && openOther(kit, kind, file);
}

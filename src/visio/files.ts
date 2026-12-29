// Opening and saving drawings, each format loaded when it is first needed. This is all of `tenoffice/visio` that somebody
// needs who only opens a file, so it is by itself: `tenoffice` loads this and not what drawings are made with.
import type { Format, WriteOptions } from '../core/document/document.ts';
import { openFile, saveFile, writtenBy, type OpenOptions, type SavedAs } from '../core/document/files.ts';
import type { VisioDocument } from './model.ts';

const FORMATS = {
  vsdx: async () => (await import('./vsdx/index.ts')).vsdx,
  vsdm: async () => (await import('./vsdx/index.ts')).vsdm,
  vstx: async () => (await import('./vsdx/index.ts')).vstx,
  vstm: async () => (await import('./vsdx/index.ts')).vstm,
  vssx: async () => (await import('./vsdx/index.ts')).vssx,
  vssm: async () => (await import('./vsdx/index.ts')).vssm,
  vsd: async () => (await import('./vsd/index.ts')).vsd,
  vss: async () => (await import('./vsd/index.ts')).vss,
  vst: async () => (await import('./vsd/index.ts')).vst,
  vdx: async () => (await import('./vdx/index.ts')).vdx,
  vsx: async () => (await import('./vdx/index.ts')).vsx,
  vtx: async () => (await import('./vdx/index.ts')).vtx,
  excalidraw: async () => (await import('./excalidraw/index.ts')).excalidraw,
} satisfies Record<string, () => Promise<Format<VisioDocument>>>;

export type VisioFormat = keyof typeof FORMATS;
export const VISIO_FORMATS = Object.keys(FORMATS) as readonly VisioFormat[];
const FILES = { noun: 'Visio drawing', formats: FORMATS, readAs: { ooxml: 'vsdx' } } as const;

export const savedAs = (): Promise<readonly SavedAs[]> => writtenBy(FILES);
export const read = (data: Uint8Array, options?: OpenOptions): Promise<VisioDocument> => openFile(FILES, data, options);
export const write = (drawing: VisioDocument, format: VisioFormat = 'vsdx', options?: WriteOptions): Promise<Uint8Array<ArrayBuffer>> =>
  saveFile(FILES, drawing, format, options);

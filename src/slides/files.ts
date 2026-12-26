// Opening and saving presentations, each format loaded when it is first needed. This is all of `tenoffice/slides` that somebody needs
// who only opens a file, so it is by itself: `tenoffice` loads this and not what presentations are made with.
import type { Format, WriteOptions } from '../core/document/document.ts';
import { openFile, saveFile, writtenBy, type OpenOptions, type SavedAs } from '../core/document/files.ts';
import type { Presentation } from './model.ts';

const FORMATS = {
  pptx: async () => (await import('./pptx/index.ts')).pptx,
  pptm: async () => (await import('./pptx/index.ts')).pptm,
  potx: async () => (await import('./pptx/index.ts')).potx,
  potm: async () => (await import('./pptx/index.ts')).potm,
  ppsx: async () => (await import('./pptx/index.ts')).ppsx,
  ppsm: async () => (await import('./pptx/index.ts')).ppsm,
  ppt: async () => (await import('./ppt/index.ts')).ppt,
  pps: async () => (await import('./ppt/index.ts')).pps,
  pot: async () => (await import('./ppt/index.ts')).pot,
  odp: async () => (await import('./odp/index.ts')).odp,
  otp: async () => (await import('./odp/index.ts')).otp,
  fodp: async () => (await import('./odp/index.ts')).fodp,
} satisfies Record<string, () => Promise<Format<Presentation>>>;

export type PresentationFormat = keyof typeof FORMATS;
export const PRESENTATION_FORMATS = Object.keys(FORMATS) as readonly PresentationFormat[];
const FILES = { noun: 'presentation', formats: FORMATS, readAs: { ooxml: 'pptx' } } as const;

export const savedAs = (): Promise<readonly SavedAs[]> => writtenBy(FILES);
export const read = (data: Uint8Array, options?: OpenOptions): Promise<Presentation> => openFile(FILES, data, options);
export const write = (presentation: Presentation, format: PresentationFormat = 'pptx', options?: WriteOptions): Promise<Uint8Array<ArrayBuffer>> =>
  saveFile(FILES, presentation, format, options);

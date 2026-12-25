// Presentations: `read` opens any file there is one in, `write` saves it in the format asked for. Each format is loaded
// when it is first needed. Showing them is in `tenoffice/slides/layout`, playing them in `tenoffice/slides/animate`.
import type { Format, WriteOptions } from '../core/document/document.ts';
import { openFile, saveFile, type OpenOptions } from '../core/document/files.ts';
import type { Presentation } from './model.ts';

export * from './model.ts';
export { createPresentation, defaultNotesMaster, DEFAULT_THEME, type CreateOptions } from './create.ts';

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

export const read = (data: Uint8Array, options?: OpenOptions): Promise<Presentation> => openFile(FILES, data, options);
export const write = (presentation: Presentation, format: PresentationFormat = 'pptx', options?: WriteOptions): Promise<Uint8Array<ArrayBuffer>> =>
  saveFile(FILES, presentation, format, options);

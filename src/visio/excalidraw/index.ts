// Excalidraw's drawings: boards without edges, drawn as if by hand. The file is JSON, and so is what Excalidraw puts on the
// clipboard.
import type { Format } from '../../core/document/document.ts';
import type { VisioDocument } from '../model.ts';

export const excalidraw: Format<VisioDocument> = {
  id: 'excalidraw',
  extensions: ['excalidraw'],
  type: 'application/json',
  read: async (data, options) => (await import('./read.ts')).readDrawing(data, options),
  write: async (drawing, options) => (await import('./write.ts')).writeDrawing(drawing, options),
};

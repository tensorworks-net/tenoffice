// The page of a slide's notes, but lying: with the slide on the left and the notes beside it.
import type { Drawing } from '../../core/drawing/model.ts';
import type { Rect } from '../../core/paint/scene.ts';
import type { Presentation, Slide } from '../model.ts';
import { frameOf, type Sheet, sheetOfNotes } from '../resolve/index.ts';
import { sizeOfSheet } from './environment.ts';

const MARGIN = 36, GAP = 18;
const SLIDE = 0.55;                        // of the width goes to it

export function sheetWithNotesBeside(presentation: Presentation, slide: Slide): Sheet {
  const sheet = sheetOfNotes(presentation, slide), { width: across, height: down } = sizeOfSheet(sheet), width = Math.max(across, down), height = Math.min(across, down);
  // What is at the edges stays there.
  const moved = ({ x, y, width: wide, height: high }: Rect): Rect => ({ x: (x * width) / across, y: y + high / 2 < down / 2 ? y : y - down + height, width: (wide * width) / across, height: high });
  const edges = sheet.notesMaster!.shapes.flatMap((shape) => (shape.placeholder && !isLarge(shape) ? frameOf(shape, sheet) ?? [] : [])).map(moved);
  const isAbove = ({ y, height: high }: Rect): boolean => y + high / 2 < height / 2;
  const top = Math.max(MARGIN, ...edges.filter(isAbove).map(({ y, height: high }) => y + high + GAP)), bottom = Math.min(height - MARGIN, ...edges.filter((rect) => !isAbove(rect)).map(({ y }) => y - GAP));
  const room = width - 2 * MARGIN - GAP, high = Math.max(1, bottom - top), wide = Math.min(room * SLIDE, (high * presentation.width) / presentation.height);
  const places: Partial<Record<string, Rect>> = {
    slideImage: { x: MARGIN, y: top, width: wide, height: (wide * presentation.height) / presentation.width },
    body: { x: MARGIN + wide + GAP, y: top, width: room - wide, height: high },
  };
  const placed = (shape: Drawing): Drawing => {
    const frame = frameOf(shape, sheet);
    return frame ? { ...shape, frame: { ...frame, ...places[shape.placeholder?.type ?? ''] ?? moved(frame) } } : shape;
  };
  const { notes, notesMaster } = sheet;
  return {
    ...sheet, presentation: { ...presentation, notesWidth: width, notesHeight: height },
    notesMaster: { ...notesMaster!, shapes: notesMaster!.shapes.map(placed) }, ...(notes && { notes: { ...notes, shapes: notes.shapes.map(placed) } }),
  };
}

const isLarge = ({ placeholder }: Drawing): boolean => placeholder?.type === 'slideImage' || placeholder?.type === 'body';

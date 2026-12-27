import type { TextField } from '../../core/drawing/model.ts';
import type { Slide } from '../model.ts';

export const slideName = (slide: Slide, index: number): string => slide.name || `Slide ${index + 1}`;

// Impress fields need their current value for PowerPoint. PowerPoint 2021
// shows only the saved text of these types, so leave existing a:fld values alone.
export function pageValue({ field, id }: TextField, count: number, name?: string): string | undefined {
  if (id !== undefined) return undefined;
  return field === 'slidecount' ? String(count) : field === 'slidename' ? name : undefined;
}

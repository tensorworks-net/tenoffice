// What only xlsx and xlsb can run, ActiveX controls and embedded objects, is in other formats the picture of how it looked last.
// There a hidden shape stands for it. Form controls are no pictures.
import type { Drawing } from '../core/drawing/model.ts';
import type { SheetDrawing } from './model.ts';

export const isFormControl = (control: string | undefined): control is string => control?.startsWith('<x14:formControlPr') ?? false;

export function asItLooked({ drawing, image }: SheetDrawing): Drawing {
  const { id, name, frame } = drawing;
  return image ? { type: 'picture', id, image, ...(name !== undefined && { name }), ...(frame && { frame }) } : drawing;
}

// MS-VSDX 2.4.4.317. Mode 1 is for top-level shapes. Mode 2 also lets a
// shape without an outline cast a shadow, for example a group or a label.
// Older files can specify the shadow directly without a display condition.
import type { SheetView } from './sheets.ts';

export function showsShadow(view: SheetView): boolean {
  if (!view.is('ShdwPattern')) return false;
  const mode = view.value('ShapeShdwShow');
  if (mode === undefined || Number(mode) === 2) return true;
  if (Number(mode) === 1) {
    if (view.parent) return false;
    if (view.type === 'group' && view.shapes.length) return true;
  }
  return view.sections().some((section) => /^Geometry\d+$/.test(section));
}

// A group with its own single shadow does not draw the effect on each part as well.
export const sharedShadow = (view: SheetView, visible: boolean): boolean =>
  visible && view.type === 'group' && view.value('ShapeShdwShow') !== undefined && view.number('ShapeShdwShow') === 0;

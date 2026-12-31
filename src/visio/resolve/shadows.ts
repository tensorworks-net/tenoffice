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

// With 0 the group only casts its own geometry. A glow or reflection
// collects all the members into the same silhouette as their group.
export const castsMembers = (view: SheetView): boolean =>
  view.number('ShapeShdwShow', 2) !== 0 || view.number('GlowSize') > 0 || view.number('ReflectionSize') > 0;

// On screen, DisplayMode 0 suppresses the whole group if Visio needs to
// assemble its silhouette. On paper the members still draw, without it.
export const hidesMembers = (view: SheetView): boolean =>
  view.type === 'group' && !view.number('DisplayMode', 2) && (view.number('GlowSize') > 0 || view.number('ReflectionSize') > 0 ||
    view.number('ShapeShdwShow', 2) !== 0 && showsShadow(view));

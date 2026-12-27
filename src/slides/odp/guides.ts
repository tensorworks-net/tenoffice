// Settings of the Impress view, including guides: 'H2470V3422', each in hundredths of a millimeter.
import { configItem, type SettingValue } from '../../core/odf/settings.ts';
import { xml, type XmlElement } from '../../core/package/xml.ts';
import type { Guide, Presentation } from '../model.ts';

const UNIT = 72 / 2540, SLIDES = 'SnapLinesDrawing', NOTES = 'SnapLinesNotes';

const read = (text: SettingValue | undefined): readonly Guide[] => [...String(text ?? '').matchAll(/([HV])(-?\d+)/g)].map(([, kind, at]) => ({
  direction: kind === 'H' ? 'horizontal' : 'vertical', at: Math.round(Number(at) * UNIT * 100) / 100, userDrawn: true,
}));

const LEGACY = 'AnchoredTextOverflowLegacy';
export function readSlideView(view: ReadonlyMap<string, SettingValue>, flat: boolean): Pick<Presentation, 'guides' | 'notesGuides' | 'legacyTextOverflow'> {
  const guides = read(view.get(SLIDES)), notesGuides = read(view.get(NOTES));
  // Impress defaults to the old behavior for packaged documents only (tdf#99729).
  const legacy = view.get(LEGACY) ?? !flat;
  return { ...(guides.length && { guides }), ...(notesGuides.length && { notesGuides }), ...(legacy === true && { legacyTextOverflow: true }) };
}

// PowerPoint has two in the middle of every presentation, which nobody drew, and shows them only when it is asked to.
const isUsual = ({ direction, at, userDrawn }: Guide, width: number, height: number): boolean => !userDrawn && Math.abs(at - (direction === 'horizontal' ? height : width) / 2) < 1;

export function writeSlideView({ guides, notesGuides, width, height, notesWidth = 540, notesHeight = 720, legacyTextOverflow = false }: Presentation): readonly XmlElement[] {
  const item = (name: string, own: readonly Guide[] = [], across: number, down: number): readonly XmlElement[] => {
    const lines = own.filter((guide) => !isUsual(guide, across, down)).map(({ direction, at }) => `${direction === 'horizontal' ? 'H' : 'V'}${Math.round(at / UNIT)}`);
    return lines.length ? [configItem(name, lines.join(''))] : [];
  };
  const items = [...item(SLIDES, guides, width, height), ...item(NOTES, notesGuides, notesWidth, notesHeight)];
  return [xml('config:config-item-map-indexed', { 'config:name': 'Views' }, xml('config:config-item-map-entry', null, configItem('ViewId', 'view1'), configItem(LEGACY, legacyTextOverflow), items))];
}

// Names that reading and writing share: parts, extensions, and the attributes of slides, layouts and masters.
import type { HeaderFooter, Layout, Notes, Slide } from '../model.ts';
import { flag, length, text, type AttributeTable, type Codec } from './attributes.ts';

export const PRESENTATION_PART = '/ppt/presentation.xml';
export const MASTER_GUIDES = '{27BBF7A9-308A-43DC-89C8-2F10F3537804}', LAYOUT_GUIDES = '{DCECCB84-F9BA-43D5-87BE-67443E8EF086}';
export const COMMENTS = '{6950BFC3-D8DA-4A85-94F7-54DA5524770B}';
export const TEXT_STYLES = { titleStyle: 'p:titleStyle', bodyStyle: 'p:bodyStyle', otherStyle: 'p:otherStyle' } as const;

// A flag that is only worth keeping when it is off.
export const unlessOff: Codec<boolean> = { read: (value) => (flag.read(value) === false ? false : undefined), write: flag.write };
const hidden: Codec<boolean> = { read: (value) => flag.read(value) === false || undefined, write: (value) => flag.write(!value) };

export const NOTES: AttributeTable<Notes> = { showMasterShapes: ['showMasterSp', unlessOff], showMasterAnimations: ['showMasterPhAnim', unlessOff] };
export const SLIDE: AttributeTable<Slide> = { ...NOTES, hidden: ['show', hidden] };
export const LAYOUT: AttributeTable<Layout> = { ...NOTES, type: ['type', text] };
export const SIZE: AttributeTable<{ width: number; height: number }> = { width: ['cx', length], height: ['cy', length] };
export const HEADER_FOOTER: AttributeTable<HeaderFooter> = { slideNumber: ['sldNum', unlessOff], header: ['hdr', unlessOff], footer: ['ftr', unlessOff], date: ['dt', unlessOff] };

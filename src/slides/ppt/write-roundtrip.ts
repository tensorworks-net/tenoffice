// What a .ppt has for PowerPoint 2007 and later, in DrawingML and in small packages of their own: see roundtrip.ts.
import type { Media } from '../../core/document/document.ts';
import type { ListStyle } from '../../core/drawing/model.ts';
import { MediaWriter, type WriteContext } from '../../core/drawing/ooxml/context.ts';
import { ShapeNumbers } from '../../core/drawing/ooxml/ids.ts';
import { writeTableStyles } from '../../core/drawing/ooxml/table.ts';
import { writeListStyle } from '../../core/drawing/ooxml/text.ts';
import { writeColorMap, writeTheme, writeThemeOverride } from '../../core/drawing/ooxml/theme.ts';
import type { ColorMap, Theme } from '../../core/drawing/theme.ts';
import type { Drawing } from '../../core/drawing/model.ts';
import { writePart } from '../../core/ole/art/index.ts';
import { bytes, writeRecord } from '../../core/ole/records.ts';
import { Package } from '../../core/package/opc.ts';
import { writeXml, xml } from '../../core/package/xml.ts';
import type { HeaderFooter, Layout, Presentation, Timing } from '../model.ts';
import { writeTiming } from '../pptx/timing.ts';
import { writeLayoutElement } from '../pptx/write.ts';
import { T } from './names.ts';
import { WHICH, type TextStyles } from './roundtrip.ts';

type Files = Readonly<Record<string, Media>>;

const TYPE = 'application/vnd.openxmlformats-officedocument.', slides = (name: string): string => `${TYPE}presentationml.${name}+xml`;

// The theme stands behind a part that leads to it, and so do the parts that a slide has instead of it.
function themePackage(media: Files, part: string, type: string, relationship: string, write: typeof writeTheme | typeof writeThemeOverride, theme: Theme | Partial<Theme>): Uint8Array {
  const file = new Package(), manager = '/theme/theme/themeManager.xml';
  file.relate('', 'officeDocument', manager);
  file.set(manager, `${TYPE}themeManager+xml`, writeXml(xml('a:themeManager')));
  file.relate(manager, relationship, part);
  file.set(part, `${TYPE}${type}+xml`, writeXml(write(theme as Theme, { package: file, source: part, media: new MediaWriter(file, media, '/theme') })));
  return file.write();
}
export const writeRoundTripTheme = (theme: Theme, media: Files): Uint8Array =>
  writeRecord(T.RoundTripTheme, themePackage(media, '/theme/theme/theme1.xml', 'theme', 'theme', writeTheme, theme));
export const writeRoundTripOverride = (theme: Partial<Theme>, media: Files): Uint8Array =>
  writeRecord(T.RoundTripTheme, themePackage(media, '/theme/theme/themeOverride1.xml', 'themeOverride', 'themeOverride', writeThemeOverride, theme));

const utf8 = (text: string | Uint8Array): Uint8Array => (typeof text === 'string' ? new TextEncoder().encode(text) : text);
export const writeRoundTripMap = (map: ColorMap): Uint8Array => writeRecord(T.RoundTripColorMapping, utf8(writeXml(writeColorMap(map, 'a:clrMap'))));
export const writeRoundTripOwnMap = (map: ColorMap): Uint8Array =>
  writeRecord(T.RoundTripColorMapping, utf8(writeXml(xml('a:clrMapOvr', null, writeColorMap(map, 'a:overrideClrMapping')))));

export const writeRoundTripStyles = (styles: TextStyles, media: Files, type: number = T.RoundTripTextStyles): Uint8Array => writeRecord(type, writePart(
  { part: '/drs/slideMasters/slideMaster1.xml', type: slides('slideMaster'), relationship: 'slideMaster' }, media,
  (context) => {
    const write = (style: ListStyle | undefined, name: string) => (style ? writeListStyle(style, name, context) : xml(name));
    return xml('p:txStyles', null, write(styles.titleStyle, 'p:titleStyle'), write(styles.bodyStyle, 'p:bodyStyle'), write(styles.otherStyle, 'p:otherStyle'));
  },
));

const allIds = (drawings: readonly Drawing[]): string[] => drawings.flatMap((drawing) => [drawing.id, ...(drawing.type === 'group' ? allIds(drawing.children) : [])]);

function addOverride(context: WriteContext, theme: Partial<Theme>): void {
  const { package: file, source } = context, part = '/drs/theme/themeOverride1.xml';
  file.set(part, `${TYPE}themeOverride+xml`, writeXml(writeThemeOverride(theme, { ...context, source: part })));
  file.relate(source, 'themeOverride', part);
}

// Slides refer to a layout by its number here, and their shapes to those on it by the numbers that `ids` gives.
// Of its shapes only the placeholders are here: PowerPoint has the others, and the background, on the composite master.
export function writeRoundTripLayout({ background: _, ...given }: Layout, number: number, media: Files): { readonly record: Uint8Array; readonly ids: ShapeNumbers } {
  const layout: Layout = { ...given, shapes: given.shapes.filter(({ placeholder }) => placeholder) };
  const ids = new ShapeNumbers(['tree', ...allIds(layout.shapes)], []);
  const part = { part: `/drs/slideLayouts/slideLayout${number}.xml`, type: slides('slideLayout'), relationship: 'slideLayout' };
  return { record: writeRecord(T.RoundTripLayout, writePart(part, media, (context) => {
    if (layout.theme) addOverride(context, layout.theme);
    return writeLayoutElement(layout, { ...context, ids });
  }), { instance: number }), ids };
}

export function writeRoundTripTiming(timing: Timing, media: Files, ids: NonNullable<WriteContext['ids']>): Uint8Array {
  const part = { part: '/drs/timingInfo.xml', type: slides('timingInfo'), relationship: 'timingInfo' };
  return writeRecord(T.RoundTripAnimation, writePart(part, media, (context) => writeTiming(timing, { ...context, ids }) ?? xml('p:timing')));
}

export const writeRoundTripTableStyles = ({ tableStyles, defaultTableStyle, media }: Presentation): Uint8Array =>
  writeRecord(T.RoundTripTableStyles, writePart({ part: '/tableStyles.xml', type: slides('tableStyles'), relationship: 'tableStyles' }, media, (context) => writeTableStyles(tableStyles, defaultTableStyle, context)));

export const writeFooterDefaults = (shown: HeaderFooter): Uint8Array =>
  writeRecord(T.RoundTripFooterDefaults, bytes('u1', Object.entries(WHICH).reduce((bits, [name, bit]) => bits | (shown[name as keyof HeaderFooter] === false ? 0 : bit), 0)));

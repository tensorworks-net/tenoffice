// The colors of a theme (<loext:theme>), which is all that LibreOffice has of one.
import type { Color } from '../color.ts';
import { OFFICE_THEME } from '../drawing/office-theme.ts';
import type { Theme, ThemeSlot } from '../drawing/theme.ts';
import { child, elements, xml, type XmlElement } from '../package/xml.ts';
import { color, words } from './values.ts';

const SLOTS = words<ThemeSlot>({
  dark1: 'dk1', light1: 'lt1', dark2: 'dk2', light2: 'lt2', accent1: 'accent1', accent2: 'accent2', accent3: 'accent3', accent4: 'accent4', accent5: 'accent5', accent6: 'accent6', hyperlink: 'hlink', 'followed-hyperlink': 'folHlink',
});

// Of the usual colors, black and white are the system's.
const sameRgb = (a: Color, b: Color): boolean => 'rgb' in a && 'rgb' in b && a.rgb.toUpperCase() === b.rgb.toUpperCase();

export function readTheme(element: XmlElement | undefined, fallback: Theme = OFFICE_THEME): Theme {
  // LibreOffice 7.3 to 7.5 had the names of DrawingML.
  const colors = child(element, 'loext:theme-colors') ?? child(element, 'loext:color-table'), found: Partial<Record<ThemeSlot, Color>> = {};
  for (const { attributes } of elements(colors, 'loext:color')) {
    const said = attributes['loext:name'] ?? '', slot = SLOTS.read(said) ?? (Object.hasOwn(fallback.colors, said) ? said as ThemeSlot : undefined), value = color(attributes['loext:color']);
    if (slot && value) found[slot] = sameRgb(value, fallback.colors[slot]) ? fallback.colors[slot] : value;
  }
  if (!Object.keys(found).length) return fallback;
  const name = element!.attributes['loext:name'], colorsName = colors!.attributes['loext:name'];
  return { ...fallback, ...(name && { name }), ...(colorsName && { colorsName }), colors: { ...fallback.colors, ...found } };
}

// The fonts that the roles in the theme stand for: '+mn-lt', the Latin one of text.
export const themeFonts = ({ major, minor }: Theme): Record<string, string> => Object.fromEntries(([['mj', major], ['mn', minor]] as const).flatMap(([which, { latin, eastAsian, complex }]) =>
  ([['lt', latin], ['ea', eastAsian], ['cs', complex]] as const).flatMap(([script, name]) => (name ? [[`+${which}-${script}`, name]] : []))));

export const writeTheme = ({ name, colorsName, colors }: Theme, rgb: (color: Color) => string): XmlElement =>
  xml('loext:theme', { 'loext:name': name }, xml('loext:theme-colors', { 'loext:name': colorsName ?? name },
    (Object.keys(colors) as ThemeSlot[]).flatMap((slot) => {
      const shown = SLOTS.write(slot);
      return shown ? [xml('loext:color', { 'loext:name': shown, 'loext:color': `#${rgb(colors[slot]).toLowerCase()}` })] : [];
    })));

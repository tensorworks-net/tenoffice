// The theme of a workbook, which is a zip file in a record after a number of the version. Of the theme of 2007 there is only
// that number; later ones of Office, which have numbers too, are there like any other.
import { MediaReader } from '../../drawing/ooxml/context.ts';
import { readTheme } from '../../drawing/ooxml/theme.ts';
import { OFFICE_THEME } from '../../drawing/office-theme.ts';
import type { Theme } from '../../drawing/theme.ts';
import { Package } from '../../package/opc.ts';
import type { Reader } from './bytes.ts';

export const THEME_OF_2007: Theme = {
  ...OFFICE_THEME,
  colors: {
    dk1: { system: 'windowText', rgb: '000000' }, lt1: { system: 'window', rgb: 'FFFFFF' }, dk2: { rgb: '1F497D' },
    lt2: { rgb: 'EEECE1' },
    accent1: { rgb: '4F81BD' }, accent2: { rgb: 'C0504D' }, accent3: { rgb: '9BBB59' }, accent4: { rgb: '8064A2' },
    accent5: { rgb: '4BACC6' }, accent6: { rgb: 'F79646' },
    hlink: { rgb: '0000FF' }, folHlink: { rgb: '800080' },
  },
  major: { latin: 'Cambria', eastAsian: '', complex: '' },
};

export function readThemeRecord(reader: Reader | undefined): Theme {
  if (!reader || !reader.skip(16).left) return THEME_OF_2007;
  const file = Package.read(reader.bytes(reader.left).slice()), part = file.names.find((name) => /theme\d*\.xml$/i.test(name));
  const root = part && file.xml(part);
  return root ? readTheme(root, { package: file, source: part, media: new MediaReader(file) }) : THEME_OF_2007;
}

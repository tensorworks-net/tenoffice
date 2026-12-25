// The theme of a workbook as a record: the same small zip file that Office makes of a theme everywhere outside its own.
import { MediaWriter } from '../../../core/drawing/ooxml/context.ts';
import { writeTheme } from '../../../core/drawing/ooxml/theme.ts';
import { equal } from '../../../core/equal.ts';
import { Package } from '../../../core/package/opc.ts';
import { writeXml, xml } from '../../../core/package/xml.ts';
import type { Workbook } from '../../model.ts';
import { bytesOf } from '../../../core/ole/biff/bytes.ts';
import { THEME_OF_2007 } from '../read/theme.ts';
import { MOST, RECORD, type RecordWriter } from '../../../core/ole/biff/records.ts';

const OF_2007 = 124_226;                   // instead of the zip file: the theme that Excel 2007 has itself
const HEADER = 12, TYPE = 'application/vnd.openxmlformats-officedocument.theme+xml';
const MANAGER = 'application/vnd.openxmlformats-officedocument.themeManager+xml';

type Themed = Pick<Workbook, 'theme' | 'media'>;

export function writeThemeRecord(records: RecordWriter, workbook: Themed): void {
  const isUsual = equal(workbook.theme, THEME_OF_2007), file = isUsual ? new Uint8Array(0) : packageOf(workbook);
  const content = bytesOf((out) => out.u32(isUsual ? OF_2007 : 0).bytes(file));
  for (let at = 0; at < content.length; at += MOST - HEADER) {
    const type = at ? RECORD.ContinueFrt12 : RECORD.Theme;
    records.record(type, (out) => out.u16(type).zeros(HEADER - 2).bytes(content.subarray(at, at + MOST - HEADER)));
  }
}

function packageOf({ theme, media }: Themed): Uint8Array {
  const file = new Package(), manager = '/theme/theme/themeManager.xml', part = '/theme/theme/theme1.xml';
  file.relate('/', 'officeDocument', manager);
  file.set(manager, MANAGER, writeXml(xml('a:themeManager')));
  file.relate(manager, 'theme', part);
  file.set(part, TYPE,
    writeXml(writeTheme(theme, { package: file, source: part, media: new MediaWriter(file, media, '/theme/media') })));
  return file.write();
}

import { expect, test } from 'vitest';
import { findStorage, readCfb, readStream, writeCfb } from '../../core/package/cfb.ts';
import { Package } from '../../core/package/opc.ts';
import { createWorkbook } from '../create.ts';
import { xlsb } from '../xlsb/index.ts';
import { xlsm, xlsx } from '../xlsx/index.ts';
import { xls } from './index.ts';

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
const data = bytes('<?mso-contentType?><Invoice xmlns="urn:example">Åland</Invoice>');
const properties = bytes('<ds:datastoreItem xmlns:ds="http://schemas.openxmlformats.org/officeDocument/2006/customXml" ds:itemID="{A55F61D0-C5D2-4B05-BB30-A834190B0B37}"/>');

async function legacy(damaged = false): Promise<Uint8Array> {
  const body = readStream(readCfb(await xls.write!(createWorkbook())), 'Workbook')!;
  return writeCfb({ entries: [['Workbook', body], ['MsoDataStore', { entries: [
    ['Original', { entries: [['Item', data], ['Properties', properties]] }],
    ...damaged ? [['Broken', { entries: [['Item', bytes('<other/>')]] }]] as const : [],
  ] }]] });
}

test('custom XML and its GUID survive XLS, XLSX, XLSM and XLSB conversions', async () => {
  let book = await xls.read!(await legacy());
  expect(readStream(readCfb(await xls.write!(book)), 'MsoDataStore/Original/Item')).toEqual(data);
  for (const format of [xlsx, xlsb, xlsm]) {
    const file = await format.write!(book), parts = Package.read(file);
    const item = parts.related(parts.related('', 'officeDocument')!, 'customXml')!;
    expect(parts.data(item)).toEqual(data);
    expect(parts.data(parts.related(item, 'customXmlProps')!)).toEqual(properties);
    const modern = await format.read!(file), saved = await xls.write!(modern);
    const store = findStorage(readCfb(saved), 'MsoDataStore')!;
    expect(store.entries.size).toBe(1);
    const name = [...store.entries.keys()][0]!;
    expect(readStream(store, `${name}/Item`)).toEqual(data);
    expect(readStream(store, `${name}/Properties`)).toEqual(properties);
    book = await xls.read!(saved);
  }
});

test('the original store stays intact in XLS and only complete items reach XLSX', async () => {
  const book = await xls.read!(await legacy(true)), warnings: string[] = [];
  const saved = await xls.write!(book, { password: 'sample', onWarning: ({ message }) => { warnings.push(message); } });
  expect(readStream(readCfb(saved), 'MsoDataStore/Broken/Item')).toEqual(bytes('<other/>'));
  expect(warnings).toEqual([expect.stringContaining('without the workbook password')]);
  const parts = Package.read(await xlsx.write!(book, { onWarning: ({ message }) => { warnings.push(message); } }));
  expect(parts.relationships('/xl/workbook.xml').filter(({ type }) => type === 'customXml')).toHaveLength(1);
  expect(warnings.at(-1)).toContain('custom XML item');
});

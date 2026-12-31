import { expect, test } from 'vitest';
import { Package } from '../../core/package/opc.ts';
import { createWorkbook } from '../create.ts';
import { xlsb } from '../xlsb/index.ts';
import { xlsx } from '../xlsx/index.ts';
import { xls } from './index.ts';
import { readPath, writePath } from './paths.ts';

const bases = ['xlStartup', 'xlAlternateStartup', 'xlLibrary'] as const;
const prefix = 'http://schemas.microsoft.com/office/2006/relationships/xlExternalLinkPath/';

test('VirtualPath distinguishes the startup, alternate startup and library directories', () => {
  bases.forEach((base, i) => {
    const path = '\x01' + String.fromCharCode(6 + i) + 'sub dir\x03tool#1.xls';
    expect(readPath(path)).toEqual({ target: 'sub%20dir/tool%231.xls', base });
    expect(writePath('sub%20dir/tool%231.xls', undefined, base)).toBe(path);
  });
  for (const [path, target] of [
    ['\x01\x01@501200.xls', 'file://501200.xls'], // tdf#171084
    ['\x01\x01@server\x03share\x03book.xls', 'file:///\\\\server\\share\\book.xls'],
    ['\x01\x04sub dir\x03book.xls', '../sub%20dir/book.xls'],
    ['\x01\x01Csub dir\x03book.xls', 'file:///C:\\sub%20dir\\book.xls'],
  ] as const) {
    expect(readPath(path)).toEqual({ target });
    expect(writePath(target)).toBe(path);
  }
});

test('links with the same name in different Excel folders survive XLS, XLSX and XLSB conversion', async () => {
  const link = { target: 'personal.xls', sheets: [{ name: 'Sheet1', cells: { B2: 42 } }] };
  const externals = [...bases.map((base) => ({ ...link, base })), link];
  const source = { ...createWorkbook(), externals };
  const first = await xls.read!(await xls.write!(source));
  for (const codec of [xlsx, xlsb]) {
    const data = await codec.write!(first), file = Package.read(data), extension = codec === xlsx ? 'xml' : 'bin';
    externals.forEach((_, i) => {
      const base = bases[i], part = '/xl/externalLinks/externalLink' + (i + 1) + '.' + extension;
      expect(file.relationships(part)).toMatchObject([{
        type: base ?? 'externalLinkPath', external: true, target: 'personal.xls', ...(base && { uri: prefix + base }),
      }]);
    });
    const saved = await xls.read!(await xls.write!(await codec.read!(data)));
    expect(saved.externals?.map(({ base }) => base)).toEqual([...bases, undefined]);
    expect(saved.externals).toMatchObject(externals);
  }
});

test('an unmodeled workbook relationship retains its original URI', async () => {
  const source = { ...createWorkbook(), externals: [{ target: 'missing.xls', sheets: [] }] };
  const file = Package.read(await xlsx.write!(source)), part = '/xl/externalLinks/externalLink1.xml';
  const { id, target } = file.relationships(part)[0]!;
  file.unrelate(part, id);
  file.relate(part, 'xlPathMissing', target, { id, uri: prefix + 'xlPathMissing', external: true });
  const saved = await xlsx.read!(file.write());
  expect(saved.externals?.[0]?.base).toBeUndefined();
  expect(Package.read(await xlsx.write!(saved)).relationships(part)).toMatchObject([{ uri: prefix + 'xlPathMissing', target }]);
});

import { expect, test } from 'vitest';
import { LIMITS, setLimits } from '../limits.ts';
import { zlib } from './deflate.ts';
import { ExcessError, InflateError } from './inflate.ts';
import { Package } from './opc.ts';
import { Room } from './room.ts';
import { readZip, writeZip } from './zip.ts';

const packed = zlib(new Uint8Array(4e5));

test('what is unpacked and what is copied counts together', () => {
  setLimits({ unpacked: 1e6 });
  try {
    const room = new Room(packed.length);
    expect(room.unzlib(packed).length).toBe(4e5);
    room.take(5e5);
    expect(() => room.unzlib(packed)).toThrow(ExcessError);
    expect(() => room.take(1)).toThrow(ExcessError);
  } finally { setLimits(LIMITS); }
});

test('what is damaged counts as far as it goes, and the rest goes on', () => {
  setLimits({ unpacked: 1e6 });
  try {
    const room = new Room(), damaged = packed.slice(0, packed.length >> 1);
    expect(() => room.unzlib(Uint8Array.of(1, 2, 3))).toThrow(InflateError);
    expect(() => { for (let i = 0; i < 100; i++) try { room.unzlib(damaged); } catch (error) { if (error instanceof ExcessError) throw error; } }).toThrow(ExcessError);
  } finally { setLimits(LIMITS); }
});

test('a part that is read for thousands of places is too much, one that is read a few times is not', () => {
  const [entry] = readZip(writeZip([{ name: 'a', data: new Uint8Array(1e6) }])).values();
  for (let i = 0; i < 12; i++) expect(entry!.read().length).toBe(1e6);
  expect(() => { for (let i = 0; i < 100; i++) entry!.read(); }).toThrow(/too large/);
  expect(() => { for (let i = 0; i < 100; i++) for (const _ of entry!.pieces!()) break; }).toThrow(/too large/);

  const flat = new Package();
  flat.set('/a.xml', 'text/xml', `<a>${'<b/>'.repeat(1e5)}</a>`);
  const file = Package.read(flat.writeFlat('Word.Document'));
  expect(file.xml('/a.xml')!.children.length).toBe(1e5);
  expect(() => { for (let i = 0; i < 200; i++) file.data('/a.xml'); }).toThrow(ExcessError);
});

test('a hundred thousand relationships are found as quickly as a few', () => {
  const file = new Package(), start = performance.now();
  expect(Array.from({ length: 1e5 }, (_, i) => file.relate('/a.xml', 'image', `/${i}.png`)).findIndex((id, i) => id !== `rId${i + 1}`)).toBe(-1);
  expect(file.relationship('/a.xml', 'rId99999')?.target).toBe('/99998.png');
  expect(file.relate('/a.xml', 'image', '/7.png')).toBe('rId8');
  file.unrelate('/a.xml', 'rId8');
  expect([file.relationship('/a.xml', 'rId8'), file.relate('/a.xml', 'image', '/7.png')]).toEqual([undefined, 'rId100001']);
  expect(performance.now() - start).toBeLessThan(5000);
});

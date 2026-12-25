import { describe, expect, it } from 'vitest';
import { bytesOf, Reader, Writer } from './bytes.ts';

describe('Writer', () => {
  it('keeps what is written while its room grows', () => {
    const out = new Writer(1);
    out.u8(1).u16(2).u32(3).f64(4.5).zeros(3).bytes([5, 6]).latin('ab').utf16('č');
    const reader = new Reader(out.copy());
    expect([reader.u8(), reader.u16(), reader.u32(), reader.f64()]).toEqual([1, 2, 3, 4.5]);
    expect([...reader.bytes(5)]).toEqual([0, 0, 0, 5, 6]);
    expect(reader.latin(2) + reader.utf16(1)).toBe('abč');
  });

  it('writes zeros over what was there before it was cut back', () => {
    const out = new Writer(8).bytes([1, 2, 3, 4]);
    out.length = 1;
    expect([...out.zeros(3).copy()]).toEqual([1, 0, 0, 0]);
  });
});

describe('Reader', () => {
  it('refuses to read past the end', () => {
    expect(() => new Reader(bytesOf((out) => out.u16(1))).u32()).toThrow(RangeError);
  });

  it('knows the next break behind where it is', () => {
    const reader = new Reader(new Uint8Array(10), 0, 10, [3, 7]);
    expect(reader.nextBreak).toBe(3);
    expect(reader.skip(3).nextBreak).toBe(7);
    expect(reader.skip(4).nextBreak).toBe(10);
  });
});

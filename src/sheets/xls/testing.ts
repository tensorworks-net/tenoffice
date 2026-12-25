// For the tests: files made of records by hand, as versions of Excel wrote them that nothing writes any more.
import { bytesOf, type Writer } from '../../core/ole/biff/bytes.ts';

export type TestRecord = readonly [number: number, content?: (out: Writer) => unknown];

export const stream = (...records: readonly TestRecord[]): Uint8Array => bytesOf((out) => {
  for (const [number, content] of records) {
    const data = content ? bytesOf((inner) => void content(inner)) : new Uint8Array();
    out.u16(number).u16(data.length).bytes(data);
  }
});

export const string = (out: Writer, text: string): Writer => out.u8(text.length).latin(text);
export const END: TestRecord = [0x0a];

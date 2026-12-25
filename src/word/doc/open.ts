// The streams of a document: a compound file has the text and the pages of formatting in one of them, the tables that say
// what is where in another, and pictures in a third. Before Word 97 there was only the first, and before Word 6 no
// compound file around it either ([MS-DOC] 2.1).
import { DocumentError, type ReadOptions } from '../../core/document/document.ts';
import { findStorage, isCfb, readCfb, readStream, type CfbStorage } from '../../core/package/cfb.ts';
import { decryptWord, isEncryptedWord, readEncryptedSummary } from '../../core/package/crypto/binary.ts';
import { DOCUMENT_SUMMARY, readOleProperties, SUMMARY } from '../../core/document/ole-properties.ts';
import type { DocumentProperties } from '../../core/document/document.ts';
import type { Streams } from './characters.ts';
import { readFib, type Fib } from './fib.ts';
import { HIDDEN_PROPERTIES } from './protect.ts';

export interface Opened {
  readonly file: CfbStorage | undefined;
  readonly fib: Fib;
  readonly streams: Streams;
  readonly properties: DocumentProperties;
}

const NOTHING = new Uint8Array();

export function open(data: Uint8Array, { password }: ReadOptions): Opened {
  const file = isCfb(data) ? readCfb(data) : undefined;
  const main = file ? readStream(file, 'WordDocument') ?? (findStorage(file, 'Book') || findStorage(file, 'Workbook') ? undefined : NOTHING) : data;
  if (!main?.length) throw new DocumentError(file ? 'unsupported' : 'damaged', 'There is no document in the file');
  const fib = readFib(main), other = fib.table === '1Table' ? '0Table' : '1Table';
  const table = fib.isWord97 && file ? readStream(file, fib.table) ?? readStream(file, other) ?? NOTHING : main;
  const stream = file && readStream(file, 'Data'), streams = { main, table, data: stream ?? (fib.isWord97 ? NOTHING : main) };
  let summary = file && readStream(file, SUMMARY), more = file && readStream(file, DOCUMENT_SUMMARY);
  if (!isEncryptedWord(main)) return { file, fib, streams, properties: readOleProperties(summary, more) };

  const opened = decryptWord({ main, table, data: stream }, password), hidden = file && readStream(file, HIDDEN_PROPERTIES);
  if (hidden && opened.cipher) {
    const found = readEncryptedSummary(hidden, opened.cipher);
    summary = found.get(SUMMARY) ?? summary;
    more = found.get(DOCUMENT_SUMMARY) ?? more;
  }
  // Now that it can be read, what it says is not the same.
  return {
    file, fib: readFib(opened.main), streams: { main: opened.main, table: opened.table, data: opened.data ?? (fib.isWord97 ? NOTHING : opened.main) },
    properties: readOleProperties(summary, more),
  };
}

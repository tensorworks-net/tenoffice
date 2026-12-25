// Opening and saving, for the three applications: which format a file has, and whether one can do what is asked of it. Each
// format's code is loaded when it is first needed.
import { extensionOf, sniff } from '../package/sniff.ts';
import { DocumentError, type Format, type OfficeDocument, type ReadOptions, type WriteOptions } from './document.ts';

export interface OpenOptions extends ReadOptions {
  readonly name?: string;                  // the file's, which helps where its content leaves open what it is
}

// What an application opens and saves.
export interface Files<D extends OfficeDocument, Id extends string> {
  readonly noun: string;                   // 'workbook', for messages
  readonly formats: Readonly<Record<Id, () => Promise<Format<D>>>>;
  readonly readAs?: Readonly<Record<string, Id>>; // files that go by another name
}

const own = <T>(table: Readonly<Record<string, T>>, key: string): T | undefined => (Object.hasOwn(table, key) ? table[key] : undefined);

export async function openFile<D extends OfficeDocument, Id extends string>({ noun, formats, readAs = {} }: Files<D, Id>, data: Uint8Array, options: OpenOptions = {}): Promise<D> {
  // If the content does not say what it is, its name may: the reader for that will tell what is wrong with it.
  const found = sniff(data, options.name)?.format ?? extensionOf(options.name ?? '');
  const load = own(formats, own(readAs, found) ?? found);
  if (!load) throw new DocumentError('unsupported', found ? `This is no ${noun}, but ${found}` : `This is no ${noun}`);
  const { id, read } = await load();
  if (!read) throw new DocumentError('unsupported', `Files of the format ${id} cannot be read`);
  return read(data, options);
}

export async function saveFile<D extends OfficeDocument, Id extends string>({ noun, formats }: Files<D, Id>, document: D, format: Id, options: WriteOptions = {}): Promise<Uint8Array<ArrayBuffer>> {
  const load = own(formats, format);
  if (!load) throw new DocumentError('unsupported', `A ${noun} cannot be saved as ${format}`);
  const { write, encrypts } = await load();
  if (!write) throw new DocumentError('unsupported', `Files of the format ${format} cannot be written`);
  if (options.password && !encrypts) throw new DocumentError('unsupported', `Files of the format ${format} cannot have a password`);
  return write(document, options);
}

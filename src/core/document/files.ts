// Opening and saving, for the three applications: which format a file has, and whether one can do what is asked of it. Each
// format's code is loaded when it is first needed.
import { entryOf } from '../entries.ts';
import { TooLarge } from '../error.ts';
import { extensionOf, sniffFile } from '../package/kinds.ts';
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

// What a document can be saved as, for a list to choose from.
export type SavedAs = Pick<Format<OfficeDocument>, 'id' | 'extensions' | 'type' | 'encrypts'>;
export const writtenBy = async <D extends OfficeDocument>({ formats }: Files<D, string>): Promise<readonly SavedAs[]> =>
  (await Promise.all(Object.values(formats).map((load) => load()))).filter(({ write }) => write);

export const TOO_MUCH = 'has something in it that is too long or too deep';

export async function openFile<D extends OfficeDocument, Id extends string>({ noun, formats, readAs = {} }: Files<D, Id>, data: Uint8Array, options: OpenOptions = {}): Promise<D> {
  // If the content does not say what it is, its name may: the reader for that will tell what is wrong with it.
  const known = await sniffFile(data, options.name), found = known?.format ?? extensionOf(options.name ?? '');
  const load = entryOf(formats, entryOf(readAs, found) ?? found);
  if (!load) throw new DocumentError('unsupported', found ? `This is no ${noun}, but ${known?.noun ?? found}` : `This is no ${noun}`);
  const { id, read } = await load();
  if (!read) throw new DocumentError('unsupported', `Files of the format ${id} cannot be read`);
  try {
    return await read(data, options);
  } catch (error) {
    if (error instanceof TooLarge) throw new DocumentError('large', `This ${noun} is too large: ${error.message.charAt(0).toLowerCase()}${error.message.slice(1)}`, { cause: error });
    // What an engine throws when its stack is full or a text or a list longer than it can have; Firefox has its own name for that.
    if (error instanceof RangeError || (error instanceof Error && error.name === 'InternalError')) throw new DocumentError('damaged', `This ${noun} ${TOO_MUCH}`, { cause: error });
    throw error;
  }
}

export async function saveFile<D extends OfficeDocument, Id extends string>({ noun, formats }: Files<D, Id>, document: D, format: Id, options: WriteOptions = {}): Promise<Uint8Array<ArrayBuffer>> {
  const load = entryOf(formats, format);
  if (!load) throw new DocumentError('unsupported', `A ${noun} cannot be saved as ${format}`);
  const { write, encrypts } = await load();
  if (!write) throw new DocumentError('unsupported', `Files of the format ${format} cannot be written`);
  if (options.password && !encrypts) throw new DocumentError('unsupported', `Files of the format ${format} cannot have a password`);
  return write(document, options);
}

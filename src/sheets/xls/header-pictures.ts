// The pictures in headers and footers (HFPicture). They are drawings of their own, apart from those of the sheets, and
// each has the name of the place it is at: 'LH', 'CF', 'RHFIRST'.
import type { Media } from '../../core/document/document.ts';
import type { Picture } from '../../core/drawing/model.ts';
import { entryOf, setEntry } from '../../core/entries.ts';
import {
  CLIENT_ANCHOR, ArtNumbers, ArtPictures, ArtPictureStore, readDrawings, readShapes, writeDrawings, writeGroupContainer,
} from '../../core/ole/art/index.ts';
import { concat, recordAt, writeRecord } from '../../core/ole/records.ts';
import type { HeaderPicture } from '../model.ts';
import { bytesOf, Reader } from '../../core/ole/biff/bytes.ts';
import { MOST, RECORD, type RecordWriter } from '../../core/ole/biff/records.ts';

const HEADER = 14, CONTINUES = 4, PIXEL = 0.75;
export const OF_SHEET = 1, OF_BOOK = 2;

type Pictures = Readonly<Record<string, HeaderPicture>>;
const boxOf = (data: Uint8Array): { width: number; height: number } => {
  const reader = new Reader(data);
  return { width: reader.u32() * PIXEL, height: reader.u32() * PIXEL };
};

export class HeaderPictureReader {
  readonly #group: Uint8Array[] = [];
  #pictures: ArtPictures | undefined;

  // The part of the workbook, in one of its records.
  add(reader: Reader): void { this.#group.push(reader.skip(HEADER).bytes(reader.left)); }

  // Those of a sheet, from its records. `put` adds a medium to the document's, and gives its id.
  read(pieces: readonly Uint8Array[], put: (media: Media) => string): Pictures {
    const pictures = (this.#pictures ??= new ArtPictures(this.#group.length ? recordAt(concat(this.#group), 0) : undefined));
    const found: Record<string, HeaderPicture> = {};
    const art = readShapes(concat(pieces.map((piece) => piece.subarray(HEADER))));
    for (const drawing of readDrawings(art, {
      pictures, scheme: () => undefined,
      box: ({ host }) => {
        const anchor = host.find(({ type }) => type === CLIENT_ANCHOR);
        return anchor && { x: 0, y: 0, ...boxOf(anchor.data) };
      },
    })) {
      const medium = drawing.type === 'picture' ? entryOf(pictures.media, drawing.image.media ?? '') : undefined;
      if (medium && drawing.name && drawing.frame) {
        setEntry(found, drawing.name, { media: put(medium), width: drawing.frame.width, height: drawing.frame.height });
      }
    }
    return found;
  }
}

export class HeaderPictureWriter {
  readonly #numbers = new ArtNumbers();
  readonly #pictures: ArtPictureStore;
  #isUsed = false;

  // `lost` is told of pictures that the format does not have.
  constructor(media: Readonly<Record<string, Media>>, lost: () => void) { this.#pictures = new ArtPictureStore(media, lost); }

  writeSheet(records: RecordWriter, pictures: Pictures): void {
    const drawings = Object.entries(pictures).map(([name, { media, width, height }]): Picture => ({
      type: 'picture', id: name, name, image: { type: 'image', media }, frame: { x: 0, y: 0, width, height },
    }));
    if (!drawings.length) return;
    this.#isUsed = true;
    const { container } = writeDrawings(drawings, {
      pictures: this.#pictures, numbers: this.#numbers, colors: {},
      records: (_, { width, height }) =>
        [
          writeRecord(CLIENT_ANCHOR,
            bytesOf((out) => out.u32(Math.max(1, Math.round(width / PIXEL))).u32(Math.max(1, Math.round(height / PIXEL))))),
        ],
    });
    writePieces(records, container, OF_SHEET);
  }

  writeBook(records: RecordWriter): void {
    if (this.#isUsed) {
      writePieces(records, writeGroupContainer({ numbers: this.#numbers, pictures: this.#pictures }).container, OF_BOOK);
    }
  }
}

function writePieces(records: RecordWriter, data: Uint8Array, kind: number): void {
  const room = MOST - HEADER;
  for (let at = 0; at < data.length; at += room) {
    records.record(RECORD.HFPicture,
      (out) => out.u16(RECORD.HFPicture).zeros(10).u8(kind | (at ? CONTINUES : 0)).u8(0).bytes(data.subarray(at, at + room)));
  }
}

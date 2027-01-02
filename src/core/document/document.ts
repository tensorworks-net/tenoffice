// What Word documents, workbooks and presentations have in common.
export { DocumentError } from '../error.ts';

// A picture, sound, embedded file or font. The bytes are kept as they came.
export interface Media {
  readonly type: string;                   // 'image/png'
  readonly data: Uint8Array;
  readonly name?: string;                  // the file's or the part's
  // Of a part that refers to others, as the data of a diagram does. Targets are ids of media, addresses if external, or
  // what the document calls the part itself, as links do: with `anchor` the id of a slide.
  readonly relationships?: readonly { readonly id: string; readonly type: string; readonly target: string; readonly external?: boolean; readonly anchor?: true; readonly uri?: string }[];
}

export interface DocumentProperties {
  readonly title?: string;
  readonly subject?: string;
  readonly author?: string;
  readonly lastAuthor?: string;
  readonly keywords?: string;
  readonly description?: string;
  readonly category?: string;
  readonly status?: string;
  readonly language?: string;
  readonly revision?: number;
  readonly created?: string;               // ISO 8601
  readonly modified?: string;
  readonly printed?: string;
  readonly application?: string;
  readonly company?: string;
  readonly manager?: string;
  readonly template?: string;
  readonly custom?: Readonly<Record<string, string | number | boolean>>;
  readonly extra?: string;                 // XML: what docProps or meta.xml says beyond these, and custom properties of rarer types as they were
}

// Parts of the file that this library does not model (macros, custom XML, ribbon changes, printer settings), so that
// writing the same kind of file puts them back. Keyed by the part's name.
export interface KeptPart {
  readonly type: string;
  readonly data: Uint8Array;
  readonly relationships?: readonly { readonly id: string; readonly type: string; readonly target: string; readonly external?: boolean; readonly uri?: string }[];
  readonly from?: { readonly source: string; readonly id: string; readonly type: string; readonly uri?: string }; // the relationship that led to it
}

// What a document says about a font it uses, for whoever does not have it. Often much is missing.
export interface FontInfo {
  readonly alternative?: string;           // another font to take instead, or several with commas
  readonly panose?: string;                // ten bytes in hexadecimal that describe its look
  readonly charset?: string;               // a byte in hexadecimal: what Windows calls the characters it was made for
  readonly family?: 'roman' | 'swiss' | 'modern' | 'script' | 'decorative' | 'auto';
  readonly pitch?: 'fixed' | 'variable' | 'default';
  readonly embedded?: { readonly regular?: string; readonly bold?: string; readonly italic?: string; readonly boldItalic?: string }; // ids of the media
  readonly extra?: string;
}

export interface OfficeDocument {
  readonly media: Readonly<Record<string, Media>>;
  readonly fonts?: Readonly<Record<string, FontInfo>>; // by family; core/fonts/document-fonts.ts makes use of them
  readonly properties: DocumentProperties;
  readonly kept?: { readonly format: string; readonly parts: Readonly<Record<string, KeptPart>> };
}

// Something in a file that could not be read or is not supported, told to whoever opened it. Reading goes on.
export interface Warning {
  readonly message: string;
  readonly where?: string;
}

// ---- file formats ----

export interface ReadOptions {
  readonly password?: string;
  readonly onWarning?: (warning: Warning) => void;
  // Only so many of the first slides, for a picture of the file, or to show something while all of it is read elsewhere;
  // not for saving. Formats that hold everything in one piece give everything.
  readonly first?: number;
  // A file that has more than it may (`elements`, `cells` and `unpacked` of `setLimits`) is refused. With this it is read as far as that, and
  // this is called: to be looked at, not for saving.
  readonly onTooLarge?: () => void;
}

export interface WriteOptions {
  readonly password?: string;              // to open the file with: only for formats with `encrypts`
  readonly onWarning?: (warning: Warning) => void; // about what the format has no way to say
}

// One file format, for one kind of document. Each is a module of its own (word/docx, sheets/xls…) that nothing imports
// but for its use, so an application only loads the formats it meets.
export interface Format<D extends OfficeDocument> {
  readonly id: string;                     // 'docx'
  readonly extensions: readonly string[];  // the first is the one to save with
  readonly type: string;                   // MIME
  read?(data: Uint8Array, options?: ReadOptions): D | Promise<D>;
  write?(document: D, options?: WriteOptions): Uint8Array<ArrayBuffer> | Promise<Uint8Array<ArrayBuffer>>;
  readonly encrypts?: true;                // `write` heeds a password
}

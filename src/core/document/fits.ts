// What all documents have, as schemas (schema.ts).
import type { DocumentProperties, FontInfo, KeptPart, Media, OfficeDocument } from './document.ts';
import { bytes, either, flag, list, must, named, numberIn, one, shape, text, yes, type Props } from './schema.ts';

const TEXT = must(text), number = numberIn(-1e15, 1e15), REFERENCE = { id: TEXT, type: TEXT, target: TEXT, external: flag, uri: text };
type Reference = NonNullable<Media['relationships']>[number];
type KeptReference = NonNullable<KeptPart['relationships']>[number];

export const DOCUMENT: Props<OfficeDocument> = {
  media: must(named(shape<Media>({ type: TEXT, data: must(bytes), name: text, relationships: list(shape<Reference>({ ...REFERENCE, anchor: yes })) }))),
  fonts: named(shape<FontInfo>({
    alternative: text, panose: text, charset: text, family: one('roman', 'swiss', 'modern', 'script', 'decorative', 'auto'), pitch: one('fixed', 'variable', 'default'), extra: text,
    embedded: shape<NonNullable<FontInfo['embedded']>>({ regular: text, bold: text, italic: text, boldItalic: text }),
  })),
  properties: must(shape<DocumentProperties>({
    title: text, subject: text, author: text, lastAuthor: text, keywords: text, description: text, category: text, status: text, language: text, revision: number, created: text, modified: text, printed: text, application: text,
    company: text, manager: text, template: text, custom: named(either(text, number, flag)), extra: text,
  })),
  kept: shape<NonNullable<OfficeDocument['kept']>>({
    format: TEXT,
    parts: must(named(shape<KeptPart>({
      type: TEXT, data: must(bytes), relationships: list(shape<KeptReference>(REFERENCE)), from: shape<NonNullable<KeptPart['from']>>({ source: TEXT, id: TEXT, type: TEXT, uri: text }),
    }))),
  }),
};

// What all documents have in common: core/document/document.ts.
import type { DocumentProperties, FontInfo, KeptPart, Media, OfficeDocument } from '../../document/document.ts';
import { between, BYTES, either, listOf, objectOf, only, recordOf, TEXT, WORD, XML } from './shape.ts';
import { NUMBER } from './text.ts';

const RELATIONSHIPS = listOf(objectOf<{ id: string; type: string; target: string }>({ id: TEXT, type: TEXT, target: TEXT }, {}));

// What has to be there, and what may.
export const DOCUMENT = {
  media: recordOf(objectOf<Media>({ type: TEXT, data: BYTES }, { name: TEXT, relationships: RELATIONSHIPS })),
  properties: objectOf<DocumentProperties>({}, {
    title: TEXT, subject: TEXT, author: TEXT, lastAuthor: TEXT, keywords: TEXT, description: TEXT, category: TEXT, status: TEXT, language: TEXT, revision: NUMBER, created: TEXT, modified: TEXT, printed: TEXT,
    application: TEXT, company: TEXT, manager: TEXT, template: TEXT, custom: recordOf(either(TEXT, between(-Infinity, Infinity), only(true, false))), extra: XML,
  }),
};
export const MORE = {
  fonts: recordOf(objectOf<FontInfo>({}, { alternative: TEXT, panose: TEXT, charset: TEXT, family: WORD, pitch: WORD, embedded: recordOf(TEXT), extra: XML })),
  kept: objectOf<Exclude<OfficeDocument['kept'], undefined>>({ format: TEXT, parts: recordOf(objectOf<KeptPart>({ type: TEXT, data: BYTES }, {
    relationships: RELATIONSHIPS, from: objectOf<Exclude<KeptPart['from'], undefined>>({ source: TEXT, id: TEXT, type: TEXT }, { uri: TEXT }),
  })) }, {}),
};

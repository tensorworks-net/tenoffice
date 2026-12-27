// Word's files since 2007: documents and templates, with or without macros, which differ in the type of the main part. And
// the "Word XML Document", which is the same in one XML file.
import type { Format } from '../../core/document/document.ts';
import { lockOoxml, unlockOoxml } from '../../core/package/unlock.ts';
import type { WordDocument } from '../model.ts';

const kind = (id: string, type: string, main: string, macros: boolean): Format<WordDocument> => ({
  id,
  extensions: [id],
  type,
  read: async (data, options) => (await import('./read.ts')).read(await unlockOoxml(data, options?.password), options),
  write: async (given, options) => {
    const [{ write }, { findDiagrams, settleDiagrams }] = await Promise.all([import('./write.ts'), import('../diagrams.ts')]), document = await settleDiagrams(given, options);
    return lockOoxml(await write(document, { type: main, macros, diagram: await findDiagrams(document), onWarning: options?.onWarning }), options?.password);
  },
  encrypts: true,
});
const plain = (id: string, name: string) => kind(id, `application/vnd.openxmlformats-officedocument.wordprocessingml.${name}`,
  `application/vnd.openxmlformats-officedocument.wordprocessingml.${name}.main+xml`, false);

export const docx = plain('docx', 'document');
export const dotx = plain('dotx', 'template');
export const docm = kind('docm', 'application/vnd.ms-word.document.macroEnabled.12', 'application/vnd.ms-word.document.macroEnabled.main+xml', true);
export const dotm = kind('dotm', 'application/vnd.ms-word.template.macroEnabled.12', 'application/vnd.ms-word.template.macroEnabledTemplate.main+xml', true);

const { encrypts, ...unprotected } = docx;
export const flat: Format<WordDocument> = {
  ...unprotected,
  id: 'flat-docx',
  extensions: ['xml'],
  type: 'application/xml',
  write: async (given, options) => {
    const [{ writePackage }, { findDiagrams, settleDiagrams }] = await Promise.all([import('./write.ts'), import('../diagrams.ts')]), document = await settleDiagrams(given, options);
    return writePackage(document, { type: `${docx.type}.main+xml`, macros: false, diagram: await findDiagrams(document), onWarning: options?.onWarning }).writeFlat('Word.Document');
  },
};

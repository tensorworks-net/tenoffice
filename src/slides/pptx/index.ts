// PowerPoint's files since 2007: presentations, templates and shows, each with or without macros. They differ only in
// the type of the main part.
import type { Presentation } from '../model.ts';
import type { Format } from '../../core/document/document.ts';
import { lockOoxml, unlockOoxml } from '../../core/package/unlock.ts';

const kind = (id: string, type: string, main: string, macros: boolean): Format<Presentation> => ({
  id,
  extensions: [id],
  type,
  read: async (data, options) => (await import('./read.ts')).read(await unlockOoxml(data, options?.password), options),
  write: async (given, options) => {
    const [{ write }, { findDiagrams, settleDiagrams }] = await Promise.all([import('./write.ts'), import('./diagrams.ts')]), presentation = await settleDiagrams(given, options);
    return lockOoxml(await write(presentation, { type: main, macros, onWarning: options?.onWarning, diagrams: await findDiagrams(presentation) }), options?.password);
  },
  encrypts: true,
});
const plain = (id: string, name: string) => kind(id, `application/vnd.openxmlformats-officedocument.presentationml.${name}`,
  `application/vnd.openxmlformats-officedocument.presentationml.${name}.main+xml`, false);
const withMacros = (id: string, name: string) => kind(id, `application/vnd.ms-powerpoint.${name}.macroEnabled.12`,
  `application/vnd.ms-powerpoint.${name}.macroEnabled.main+xml`, true);

export const pptx = plain('pptx', 'presentation');
export const potx = plain('potx', 'template');
export const ppsx = plain('ppsx', 'slideshow');
export const pptm = withMacros('pptm', 'presentation');
export const potm = withMacros('potm', 'template');
export const ppsm = withMacros('ppsm', 'slideshow');

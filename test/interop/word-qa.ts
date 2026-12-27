import type { WordDocument, WordEmbed } from '../../src/word/model.ts';
import { embedsIn } from '../../src/word/walk.ts';
import type { Example } from './example.ts';

// Line numbers refer to Writer's tests at the revision of the files in the corpus.
export const upstream = 'https://github.com/LibreOffice/core/blob/3522c0c1d1b0d1ef3ab59d1e3b5622731611688c/';
type Case = Example<WordDocument>;
export function sample(suite: string, line: number, file: string, title: string, check: Case['check']): Case {
  const folder = `sw/qa/extras/${suite.replace(/\d+$/, '')}`;
  return {
    file: `libreoffice/${folder}/data/${file}`, issue: file.replace(/^(tdf|fdo)(\d+).*/, '$1#$2'),
    source: `${upstream}${folder}/${suite}.cxx#L${line}`, title, check, office: !file.endsWith('.docx'),
  };
}

export function items<T extends WordEmbed['type']>(doc: WordDocument, type: T) {
  return [...embedsIn(doc.body)].map(({ embed }) => embed).filter((embed): embed is WordEmbed & { type: T } => embed.type === type);
}

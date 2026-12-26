// Whether Word opens what we save without asking to repair it (test/strict/repair.ts): `./dev small node test/docx-strict.corpus.ts
// [part of a path] [--files docx=400,doc=250,odt=200,rtf=150] [--largest 500] [--minutes 18] [--examples 3] [--keep]`.
import { docx } from '../src/word/docx/index.ts';
import { lookForRepairs } from './strict/repair.ts';

await lookForRepairs('word', 'docx', docx.write!, { files: 'docx=400,doc=250,odt=200,rtf=150', unsound: /fuzz|crash|corrupt|encrypted|pass\/(hang|ofz)/ });

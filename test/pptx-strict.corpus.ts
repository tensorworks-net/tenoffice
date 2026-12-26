// Whether PowerPoint opens what we save without asking to repair it (test/strict/repair.ts): `./dev small node test/pptx-strict.corpus.ts
// [part of a path] [--files pptx=500,ppt=300,odp=200] [--largest 500] [--minutes 18] [--examples 3] [--keep]`.
import { pptx } from '../src/slides/pptx/index.ts';
import { lookForRepairs } from './strict/repair.ts';

// Some only look like presentations.
await lookForRepairs('slides', 'pptx', pptx.write!, { files: 'pptx=500,ppt=300,odp=200', unsound: /fuzz|crash|corrupt|encrypted|pass\/(hang|ofz)|slideshow\/[0-9a-f]{20}/ });

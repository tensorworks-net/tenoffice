// For tests: what paints drawings, tables, WordArt and what stands in space, without waiting for `loadPainters`.
import { spaceOf } from './depth/space.ts';
import { stageOf } from './depth/stage.ts';
import * as drawings from './index.ts';
import { letterLook } from './letters.ts';
import type { Painters } from './load.ts';
import * as tables from './table.ts';
import { paintWarped } from './warp.ts';

export const painters: Painters = { drawings, tables, warp: paintWarped, space: spaceOf, stageOf, letters: letterLook };

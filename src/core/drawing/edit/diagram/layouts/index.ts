// The kinds of diagrams there are to choose from, each as the program that lays it out. They go by the names that Office has
// for its own of the same look, so that it knows them again. How large things are to each other was measured in its drawings.
import type { Definition } from '../definition.ts';
import { CYCLES } from './cycles.ts';
import { HIERARCHIES } from './hierarchies.ts';
import { LISTS } from './lists.ts';
import { PROCESSES } from './processes.ts';
import { RELATIONS } from './relations.ts';

export const LAYOUTS: readonly Definition[] = [...LISTS, ...PROCESSES, ...CYCLES, ...HIERARCHIES, ...RELATIONS];

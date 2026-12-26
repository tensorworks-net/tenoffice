// For every file of tests. What is loaded ahead, as an editor does with what copying needs, is waited for: files share their
// modules, and one that was left half loaded would fail in a later file, now and then.
import { afterAll, vi } from 'vitest';

afterAll(() => vi.dynamicImportSettled());

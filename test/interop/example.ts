import type { AnyDocument } from '../../src/index.ts';
import type { Page } from '../../src/core/paint/scene.ts';

export type Stage = 'read' | 'saved' | 'office';

// The expected behavior comes from the linked issue or upstream test, independently of TenOffice.
export interface Example<D> {
  readonly file: string;
  readonly issue: string;
  readonly source: string;
  readonly title: string;
  readonly office?: boolean; // also check the conversion to DOCX, XLSX or PPTX when the input is not Office XML
  check(document: D, stage: Stage, pages: (alternate?: AnyDocument) => Promise<readonly Page[]>): void | Promise<void>;
}

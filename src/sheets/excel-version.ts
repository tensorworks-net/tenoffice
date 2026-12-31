import type { XmlElement } from '../core/package/xml.ts';
import type { Workbook } from './model.ts';

// Excel trusts cached results from its own calculation engine. Remember its
// version only for an untouched immutable input. An edit creates a new book,
// whose saved results Excel must check again even when its settings are shared.
export const xlsRecalcIds = new WeakMap<Workbook, number>();
export const savedByExcel = new WeakMap<Workbook, { readonly fileVersion: XmlElement; readonly calcId: number }>();

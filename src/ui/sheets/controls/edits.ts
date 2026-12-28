// How a control does something to cells: the commands for that are loaded when somebody first uses one, or in the first quiet moment.
import type { SheetCommand, SheetSelection } from '../../../sheets/edit/selection.ts';
import type { Workbook } from '../../../sheets/model.ts';
import type { Control, Look } from '../../kit/control.ts';
import type { Allowed } from '../protection.ts';
import type { SheetsUi } from '../ui.ts';

export type Edits = typeof import('../../../sheets/edit/index.ts');
export const edits = (): Promise<Edits> => import('../../../sheets/edit/index.ts');

export const changes = ({ isReadOnly }: SheetsUi): Look => (isReadOnly ? { off: true } : {});
export const onCells = ({ isReadOnly, hasCells }: SheetsUi): Look => (isReadOnly || !hasCells ? { off: true } : {});

type Command = (document: Workbook, selection: SheetSelection, ui: SheetsUi) => SheetCommand | undefined;
export interface More {
  readonly keys?: string;
  readonly typed?: true;
  readonly one?: boolean;
  readonly words?: string;
  readonly look?: (ui: SheetsUi) => Look;
  readonly needs?: Allowed;
  readonly says?: string;                  // when nothing could be done
}

export const act = (group: string) => (id: string, label: string, icon: string, command: (all: Edits) => Command, { needs, says, look = onCells, ...more }: More = {}): Control<SheetsUi> => ({
  id, label, icon, group, look, ...more,
  run: async (ui) => {
    const does = command(await edits());
    if (!ui.do((document, selection) => does(document, selection, ui), needs) && says) ui.kit.say(says);
  },
});

export const menu = (group: string) => (id: string, label: string, icon: string, entries: readonly string[], more: Pick<More, 'words' | 'look'> = {}): Control<SheetsUi> =>
  ({ id, label, icon, group, kind: 'menu', look: onCells, ...more, entries: () => entries });

// A dialog of its own file: what it exports by that name is called.
export const dialog = (group: string) => (id: string, label: string, icon: string, open: (ui: SheetsUi) => Promise<unknown>, more: Omit<More, 'needs' | 'says'> = {}): Control<SheetsUi> =>
  ({ id, label, icon, group, look: onCells, ...more, run: open });

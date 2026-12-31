import { entryOf } from '../../core/entries.ts';

// How much of each currency was a euro, and the decimals Excel uses for calculations.
export const EURO: Readonly<Record<string, readonly [rate: number, decimals: number]>> = {
  EUR: [1, 2], ATS: [13.7603, 2], BEF: [40.3399, 0], DEM: [1.95583, 2], ESP: [166.386, 0], FIM: [5.94573, 2], FRF: [6.55957, 2], IEP: [0.787564, 2],
  ITL: [1936.27, 0], LUF: [40.3399, 0], NLG: [2.20371, 2], PTE: [200.482, 0], GRD: [340.75, 0], SIT: [239.64, 2], MTL: [0.4293, 2], CYP: [0.585274, 2],
  SKK: [30.126, 2], EEK: [15.6466, 2], LVL: [0.702804, 2], LTL: [3.4528, 2], HRK: [7.5345, 2], BGN: [1.95583, 2],
};

// Calc uses two decimals for escudos and drachmas as well.
export const calcDecimals = (code: string): number => code === 'PTE' || code === 'GRD' ? 2 : entryOf(EURO, code)![1];

// Widths of columns: Excel's files count them in digits of the usual font, everyone else measures them. With Calibri 11 a
// digit is 7 pixels wide, and there are 5 beside the text.
import { fromPixels, pixels } from '../core/units.ts';

const DIGIT = 7, BESIDE = 5;

export const pointsOfWidth = (width: number): number => Math.round(pixels(width * DIGIT + BESIDE) * 100) / 100;
export const widthOfPoints = (points: number): number => Math.max(0, Math.round(((fromPixels(points) - BESIDE) / DIGIT) * 100) / 100);

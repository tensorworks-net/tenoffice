// Bounds measured with PowerPoint 2021 on generated .ppt and .pptx files. The first slide number may be zero.
// Outside these bounds it refuses the older file and either refuses the newer one or starts at 1.
export const firstNumber = (value: number): number => Math.max(0, Math.min(9999, Math.round(value)));
export const FIRST_NUMBER_WARNING = 'The first slide number is limited to 0 through 9999';

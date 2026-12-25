// What Excel has around formulas under "Formula Auditing" and "What-If Analysis". Each asks a `Calculation` that is done, and
// none changes anything: `insertDataTable` gives the changes to commit, `seekGoal` the number to enter.
export { type CheckOptions, findProblems, type Problem, type ProblemCell, PROBLEMS } from './check.ts';
export { type Found, type Goal, seekGoal } from './goal.ts';
export { type Step, stepsOf } from './steps.ts';
export { insertDataTable, type TableInputs } from './table.ts';
export { dependentLevels, dependentsOf, precedentLevels, precedentsOf, traceError } from './trace.ts';

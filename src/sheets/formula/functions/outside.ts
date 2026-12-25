// Functions that ask the outside world: servers, web pages, other programs. Nothing here does, so there is no result, but
// cells keep the one that their file has (see `Program.foreign`).
import { type Functions, raw, variadic } from '../signature.ts';
import { BLOCKED, NA, type Value } from '../values.ts';

const unavailable = (value: Value) => variadic([], raw, () => value);

export const functions: Functions = {
  CUBEKPIMEMBER: unavailable(NA),
  CUBEMEMBER: unavailable(NA),
  CUBEMEMBERPROPERTY: unavailable(NA),
  CUBERANKEDMEMBER: unavailable(NA),
  CUBESET: unavailable(NA),
  CUBESETCOUNT: unavailable(NA),
  CUBEVALUE: unavailable(NA),
  RTD: unavailable(NA),
  DDE: unavailable(NA),
  WEBSERVICE: unavailable(BLOCKED),
  FILTERXML: unavailable(BLOCKED),
  STOCKHISTORY: unavailable(BLOCKED),
  IMAGE: unavailable(BLOCKED),
  TRANSLATE: unavailable(BLOCKED),
  DETECTLANGUAGE: unavailable(BLOCKED),
  COPILOT: unavailable(BLOCKED),
  IMPORTTEXT: unavailable(BLOCKED),
  IMPORTCSV: unavailable(BLOCKED),
  'SQL.REQUEST': unavailable(NA),
  CALL: unavailable(BLOCKED),
  'REGISTER.ID': unavailable(BLOCKED),
};

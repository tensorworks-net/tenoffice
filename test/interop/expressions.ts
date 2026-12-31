// Compare formula contents even when the calculated value is unchanged. Keep
// the expected OpenFormula spellings independent of the exporter.
import { isDeepStrictEqual } from 'node:util';
import { chain, type CallNode, type Node } from '../../src/sheets/formula/ast.ts';
import { tryParse } from '../../src/sheets/formula/parse.ts';
import { print } from '../../src/sheets/formula/print.ts';
import type { Workbook } from '../../src/sheets/model.ts';
import { parseArea } from '../../src/sheets/refs.ts';
import { tableNames } from '../../src/sheets/xlsx/formula.ts';

const aliases = new Map(Object.entries({
  'BETA.INV': 'BETAINV', 'BINOM.DIST': 'BINOMDIST', 'BINOM.INV': 'CRITBINOM',
  'CHISQ.DIST.RT': 'CHIDIST', 'CHISQ.INV.RT': 'CHIINV', 'CHISQ.TEST': 'CHITEST',
  'CONFIDENCE.NORM': 'CONFIDENCE', 'COVARIANCE.P': 'COVAR', 'ERFC.PRECISE': 'ERFC',
  'EXPON.DIST': 'EXPONDIST', 'F.DIST.RT': 'FDIST', 'F.INV.RT': 'FINV',
  'GAMMA.DIST': 'GAMMADIST', 'GAMMA.INV': 'GAMMAINV', 'GAMMALN.PRECISE': 'GAMMALN',
  'LOGNORM.INV': 'LOGINV', 'MODE.SNGL': 'MODE', 'NORM.DIST': 'NORMDIST',
  'NORM.INV': 'NORMINV', 'NORM.S.INV': 'NORMSINV', 'PERCENTILE.INC': 'PERCENTILE',
  'PERCENTRANK.INC': 'PERCENTRANK', 'POISSON.DIST': 'POISSON', 'QUARTILE.INC': 'QUARTILE',
  'RANK.EQ': 'RANK', 'STDEV.P': 'STDEVP', 'STDEV.S': 'STDEV', 'T.INV.2T': 'TINV',
  'VAR.P': 'VARP', 'VAR.S': 'VAR', 'WEIBULL.DIST': 'WEIBULL', 'Z.TEST': 'ZTEST',
}));

// Match the entire reviewed Excel calculation independently of the exporter.
// Only its six input slots vary. Defaults and explicit omissions are checked below.
function betaInputs(node: CallNode): CallNode | undefined {
  const { args, prefix, callee } = node, first = args[0];
  if (prefix || callee || args.length !== 25 || first?.type !== 'name') return undefined;
  const marker = /^_twBeta([CDM])([3-6])(?:_(\d{1,2}))?$/.exec(first.name);
  if (!marker) return undefined;
  const legacy = marker[1] === 'C', n = Number(marker[2]), omitted = Number(marker[3] ?? 0);
  if (n < (legacy ? 3 : 4) || n > (legacy ? 5 : 6) || omitted >= 1 << n) return undefined;
  const cdf = 'BETA.DIST(_twX,_twA,_twB,TRUE,_twL,_twH)';
  const both = 'IF(_twCdf,' + cdf + ',IF(_twX=_twL,IF(_twA<1,#VALUE!,IF(_twA=1,_twB,0)),'
    + 'IF(_twX=_twH,IF(_twB<1,#VALUE!,IF(_twB=1,_twA,0)),BETA.DIST((_twX-_twL)/_twSpan,_twA,_twB,FALSE)))/_twSpan)';
  const end = marker[1] === 'M'
    ? 'IF((_twA<=0)+(_twB<=0)+(_twX<_twL)+(_twX>_twH),#VALUE!,IF(_twSpan=0,#NUM!,' + both + '))'
    : 'IF((_twA<=0)+(_twB<=0)+(_twSpan<=0),#VALUE!,IF(_twX<_twL,0,IF(_twX>_twH,IF(_twCdf,1,0),' + (legacy ? cdf : both) + ')))';
  const body = first.name + ',?,_twAlpha,?,_twShape,?,_twLow,?,_twHigh,?,_twCdf,?,_twX,--' + first.name
    + ',_twA,--_twAlpha,_twB,--_twShape,_twL,--_twLow,_twH,--_twHigh,_twSpan,_twH-_twL,' + end;
  if (args.map((arg, i) => i < 12 && i % 2 ? '?' : print(arg)).join(',') !== body) return undefined;
  const inputs = (legacy ? [1, 3, 5, 7, 9, 11] : [1, 3, 5, 11, 7, 9]).map((i) => args[i]!);
  const defaults = legacy ? ['0', '1', 'TRUE'] : ['0', '1'];
  if (inputs.slice(n).some((arg, i) => print(arg) !== defaults[n + i - (legacy ? 3 : 4)])) return undefined;
  for (let i = 0; i < n; i++) if (omitted & (1 << i)) {
    if (print(inputs[i]!) !== '0') return undefined;
    inputs[i] = { type: 'missing' };
  }
  if (marker[1] === 'D') return n === 6 ? { type: 'call', name: 'BETADIST', args: [0, 1, 2, 4, 5, 3].map((i) => inputs[i]!) } : undefined;
  return { type: 'call', name: legacy ? 'BETADIST' : 'BETA.DIST', args: inputs.slice(0, n) };
}

export function compareFormulas(before: Workbook, after: Workbook, target: string): (a: string, b: string) => boolean {
  const odf = target === 'ods' || target === 'fods';
  const fromCalc = before.dialect === 'opendocument' && (target === 'xlsx' || target === 'xlsb');
  const tables = tableNames(before), saved = tableNames(after);
  const shortened = new Map<string, string>();
  if (target === 'xlsx') for (const { name } of before.sheets)
    if (name.length > 31) shortened.set(name, name.slice(0, 31));

  function expression(node: Node, original: boolean): unknown {
    const inner = (child: Node) => expression(child, original);
    switch (node.type) {
      case 'parentheses': return inner(node.inner);
      case 'number': case 'logical': case 'text': return [node.type, node.value];
      case 'error': {
        // Excel 2021 retains the address of a deleted sheet only in the two
        // binary formats. Don't accept a new #REF! in place of a live cell.
        const text = (node.text ?? node.value).toUpperCase();
        const lost = original && target === 'xlsx' && text.startsWith('#REF!') && parseArea(text.slice(5));
        return [node.type, node.value, lost ? '#REF!' : text];
      }
      case 'array': return [node.type, node.rows];
      case 'missing': return [node.type];
      case 'unary': case 'postfix': return [node.type, node.operator, inner(node.operand)];
      case 'binary': {
        // A sum may contain thousands of terms. The space between two ranges
        // is an intersection operator and survives this comparison.
        const { first, operations } = chain(node);
        return [node.type, inner(first), operations.map((op) => [op.operator, inner(op.right)])];
      }
      case 'call': {
        if (fromCalc && !original && node.name === 'LET') {
          const beta = betaInputs(node);
          if (beta) return inner(beta);
        }
        const name = node.name?.toUpperCase(), args = node.args.map(inner);
        if (odf && name === 'BETA.DIST' && !node.prefix && args.length >= 4) {
          if (!node.args[4] || node.args[4].type === 'missing') args[4] = ['number', 0];
          if (!node.args[5]) args[5] = ['number', 1];
          else if (node.args[5].type === 'missing') args[5] = ['number', 0];
        }
        const fn = odf && name && !node.prefix ? aliases.get(name) ?? name : name;
        return [node.type, fn, node.prefix, node.callee && inner(node.callee), args];
      }
      case 'name': case 'area': case 'table': {
        const prefix = node.sheet;
        const sheet = prefix?.sheet && !prefix.book
          ? [shortened.get(prefix.sheet) ?? prefix.sheet, prefix.last && (shortened.get(prefix.last) ?? prefix.last)]
          : prefix;
        if (node.type === 'area') return [node.type, sheet, node.whole, node.from, node.to];
        if (node.type === 'name') return [node.type, sheet, node.name, node.quoted, node.prefix];
        const table = node.table?.toUpperCase();
        if (target === 'xlsx' && table && !sheet && !node.from && !node.parts.length && tables.has(table) && saved.has(table))
          return ['name', undefined, node.table, undefined, undefined];
        return [node.type, sheet, node.table, node.parts, node.from, node.to];
      }
    }
  }

  return (a, b) => {
    if (a === b) return true;
    const left = tryParse(a), right = tryParse(b);
    return !!left && !!right && isDeepStrictEqual(expression(left, true), expression(right, false));
  };
}

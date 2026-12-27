import { expect, test } from 'vitest';
import { child, elements, parseXml, serialize } from '../../package/xml.ts';
import { repairPoints } from './diagram-repair.ts';

function damaged(extra = '') {
  return parseXml('<dgm:dataModel><dgm:ptLst><dgm:pt modelId="0" type="doc"/>'
    + '<dgm:pt modelId="bad"><dgm:prSet phldrT="bad"/></dgm:pt>'
    + '<dgm:pt modelId="2" type="parTrans" cxnId="bad"/>' + extra + '</dgm:ptLst>'
    + '<dgm:cxnLst><dgm:cxn modelId="3" srcId="0" destId="1" parTransId="2"/></dgm:cxnLst></dgm:dataModel>');
}

test('a single missing point and an invalid transition reference are restored from the connection', () => {
  const repaired = repairPoints(damaged()), points = elements(child(repaired, 'dgm:ptLst'));
  expect(points.map(({ attributes }) => attributes['modelId'])).toEqual(['0', '1', '2']);
  expect(points[2]!.attributes['cxnId']).toBe('3');
  expect(child(points[1], 'dgm:prSet')!.attributes['phldrT']).toBe('bad');
  expect(repairPoints(repaired)).toBe(repaired);
});

test('ambiguous orphan nodes are left where they were', () => {
  const repaired = repairPoints(damaged('<dgm:pt modelId="other"/>'));
  expect(elements(child(repaired, 'dgm:ptLst')).map(({ attributes }) => attributes['modelId'])).toEqual(['0', 'bad', '2', 'other']);
});

test('the order of layout variables can be repaired without replacing the rest of the point', () => {
  const point = '<dgm:pt modelId="1"><dgm:prSet><dgm:presLayoutVars><dgm:bulletEnabled val="1"/><dgm:chMax val="4"/>'
    + '</dgm:presLayoutVars><dgm:style/></dgm:prSet><dgm:extLst><other flag="x"/></dgm:extLst></dgm:pt>';
  const input = parseXml('<dgm:dataModel><dgm:ptLst>' + point + '</dgm:ptLst></dgm:dataModel>');
  const repaired = repairPoints(input);
  expect(serialize(repaired)).toBe(serialize(input).replace('<dgm:bulletEnabled val="1"/><dgm:chMax val="4"/>', '<dgm:chMax val="4"/><dgm:bulletEnabled val="1"/>'));
  expect(repairPoints(repaired)).toBe(repaired);
});

// Lines between shapes. Those with corners and the curved ones find their way themselves; the others go straight.
import { connector, span, stencil, type Extras } from './build.ts';

const LINE: Extras = { fill: 'none', margin: [0, 9, 0, 9] }, TITLE: Extras = { at: [18, -14, 60, 14], anchor: 'bottom', size: 9, inset: 0 };

export default stencil('connectors', [
  connector('Connector', 'line,corners,right angle,elbow,dynamic'),
  connector('Arrow', 'connector,corners,right angle,elbow,flow', { end: 4 }),
  connector('Double arrow', 'connector,corners,both ways', { begin: 4, end: 4 }),
  connector('Dashed connector', 'line,corners,optional', { dash: 2 }),
  connector('Dashed arrow', 'connector,corners,optional', { dash: 2, end: 4 }),
  connector('Thick arrow', 'connector,corners,bold,main', { weight: 3, end: 4, endSize: 1 }),
  connector('Straight connector', 'line,direct', {}, 'straight'),
  connector('Straight arrow', 'connector,direct', { end: 4 }, 'straight'),
  connector('Straight double arrow', 'connector,direct,both ways', { begin: 4, end: 4 }, 'straight'),
  connector('Straight dashed arrow', 'connector,direct,optional', { dash: 2, end: 4 }, 'straight'),
  connector('Curved connector', 'line,curve,arc', {}, 'curved'),
  connector('Curved arrow', 'connector,curve,arc', { end: 4 }, 'curved'),
  connector('Curved double arrow', 'connector,curve,both ways', { begin: 4, end: 4 }, 'curved'),
  connector('Curved dashed arrow', 'connector,curve,optional', { dash: 2, end: 4 }, 'curved'),
  connector('Dotted connector', 'line,corners,weak', { dash: 3 }),
  connector('Connector with dots', 'line,corners,ends,circles', { begin: 10, end: 10 }),
  connector('Connector with a diamond', 'line,corners,ends', { begin: 22, end: 4 }),
  connector('Open arrow', 'connector,corners,thin', { end: 12 }),
  span('Line', 'straight,rule', [96, 0], '-M0 0H96', LINE),
  span('Double line', 'parallel,two lines', [96, 4], '-M0 0H96M0 4H96', LINE),
  span('Wavy line', 'wave,wireless,sound', [96, 8], `-M0 4${Array.from({ length: 6 }, (_, i) => `Q${i * 16 + 4} -4 ${i * 16 + 8} 4Q${i * 16 + 12} 12 ${i * 16 + 16} 4`).join('')}`, LINE),
  span('Zigzag line', 'break,spark,resistance', [96, 8], `-M0 4L4 0${Array.from({ length: 5 }, (_, i) => `L${i * 16 + 12} 8L${i * 16 + 20} 0`).join('')}L92 8L96 4`, LINE),
  span('Lightning line', 'wireless,communication link,remote', [96, 14], '-M0 7H46L42 0L54 14L50 7H96', { ...LINE, keep: [47, 0, 47, 0] }),
  span('Dimension line', 'measure,length,size,distance', [96, 12], ['-M0 0V12M96 0V12M0 6H96', 'M0 6L8 3V9ZM96 6L88 3V9Z'], { ...LINE, fill: 'line', text: 'dark', keep: [8, 0, 8, 0], label: '{=Width|<IN,IN>0.## u}', ...TITLE, margin: [0, 18, 0, 4] }),
  span('Brace', 'curly bracket,group,sum', [96, 14], '-M0 14Q0 7 8 7H40Q48 7 48 0Q48 7 56 7H88Q96 7 96 14', { ...LINE, keep: [47, 0, 47, 0], ...TITLE, margin: [0, 18, 0, 4] }),
  span('Bracket', 'square bracket,group,range', [96, 8], '-M0 8V0H96V8', { ...LINE, ...TITLE, margin: [0, 18, 0, 4] }),
]);

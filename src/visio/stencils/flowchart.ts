// The symbols of ISO 5807 for programs, data and systems, by the names that people know them by, and a few that everybody
// uses with them.
import { PILL, shape, stencil, type Size } from './build.ts';

const SIZE: Size = [96, 60];

export default stencil('flowchart', [
  shape('Process', 'step,action,task,operation,flowchart', SIZE, 'B0 0 96 60'),
  shape('Decision', 'if,question,branch,condition,yes no,flowchart', [108, 72], 'M54 0L108 36L54 72L0 36Z', { at: [22, 14, 64, 44] }),
  shape('Start or end', 'terminator,begin,stop,terminal,flowchart', [96, 36], 'B0 0 96 36', PILL),
  shape('Document', 'paper,report,print,flowchart', SIZE, 'M0 0H96V51C76 43 64 45 48 52C32 60 18 62 0 54Z', { at: [0, 0, 96, 46], points: '48 0,96 30,48 52,0 30' }),
  shape('Several documents', 'papers,reports,multiple,flowchart', SIZE, ['M12 0H96V42C92 40.500 90 41 90 41V48C87 47 84 47 84 47V54C68 47 58 50 44 55C30 60.500 16 61 0 56V12H6V6H12Z', '-M6 12H84V47M12 6H90V41'], { at: [0, 12, 84, 36], points: '54 0,96 24,42 56,0 34', round: 0 }),
  shape('Data', 'input,output,io,parallelogram,flowchart', SIZE, 'M{Controls.Slant} 0H96L{Width-Controls.Slant} 60H0Z', { at: [16, 4, 64, 52], points: '48 0,{Width-Controls.Slant*0.5} 30,48 60,{Controls.Slant*0.5} 30', controls: { Slant: ['Width*0.18', 'GUARD(Height)', 'How far it leans'] } }),
  shape('Predefined process', 'subprocess,subroutine,function,module,flowchart', SIZE, ['B0 0 96 60', '-M10 0V60M86 0V60'], { keep: [10, 0, 10, 0], at: [10, 0, 76, 60] }),
  shape('Database', 'magnetic disk,storage,data,cylinder,flowchart', [72, 72], ['M0 10A36 10 0 0 1 72 10V62A36 10 0 0 1 0 62Z', '-M0 10A36 10 0 0 0 72 10'], { keep: [0, 20, 0, 10], at: [0, 20, 72, 46] }),
  shape('Preparation', 'initialization,setup,hexagon,flowchart', SIZE, 'M15 0H81L96 30L81 60H15L0 30Z', { keep: [15, 0, 15, 0], at: [10, 0, 76, 60] }),
  shape('Manual input', 'keyboard,typing,entry,flowchart', SIZE, 'M0 14L96 0V60H0Z', { at: [0, 12, 96, 48], points: '48 7,96 30,48 60,0 37' }),
  shape('Manual operation', 'by hand,trapezoid,flowchart', SIZE, 'M0 0H96L80 60H16Z', { at: [14, 0, 68, 60], points: '48 0,88 30,48 60,8 30' }),
  shape('Loop start', 'loop limit,begin,repeat,for,while,flowchart', SIZE, 'M14 0H82L96 14V60H0V14Z', { keep: [14, 14, 14, 0], at: [0, 6, 96, 54] }),
  shape('Loop end', 'loop limit,until,repeat,next,flowchart', SIZE, 'M0 0H96V46L82 60H14L0 46Z', { keep: [14, 0, 14, 14], at: [0, 0, 96, 54] }),
  shape('Parallel mode', 'synchronize,fork,join,concurrent,flowchart', [96, 10], '-M0 0H96M0 10H96', { fill: 'none', keep: [0, 5, 0, 5], points: '48 0,48 10,24 0,24 10,72 0,72 10', at: 'below' }),
  shape('Connector', 'on-page reference,circle,jump,continue,flowchart', [30, 30], 'O15 15 15', { square: true, inset: 0, label: 'A' }),
  shape('Off-page connector', 'reference,other page,continue,flowchart', [36, 40], 'M0 0H36V26L18 40L0 26Z', { at: [0, 0, 36, 30], inset: 0, keep: [0, 0, 0, 14] }),
  shape('Delay', 'wait,pause,half round,flowchart', [84, 60], 'M0 0H{Width-Height*0.5}C{Width-Height*0.224} 0 84 {Height*0.776} 84 30C84 {Height*0.224} {Width-Height*0.224} 60 {Width-Height*0.5} 60H0Z', { at: [0, 0, 74, 60] }),
  shape('Display', 'screen,monitor,show,flowchart', SIZE, 'M0 30L18 0H78Q96 8 96 30Q96 52 78 60H18Z', { at: [14, 0, 72, 60], keep: [18, 0, 18, 0] }),
  shape('Stored data', 'storage,bow,flowchart', SIZE, 'M12 0H96A12 30 0 0 0 96 60H12A12 30 0 0 1 12 0Z', { keep: [12, 0, 12, 0], at: [8, 0, 74, 60], points: '48 0,84 30,48 60,0 30' }),
  shape('Internal storage', 'memory,core,flowchart', [72, 60], ['B0 0 72 60', '-M10 0V60M0 10H72'], { keep: [10, 10, 0, 0], at: [10, 10, 62, 50] }),
  shape('Direct access storage', 'drum,hard disk,cylinder lying,flowchart', SIZE, ['M10 0H86A10 30 0 0 1 86 60H10A10 30 0 0 1 10 0Z', '-M86 0A10 30 0 0 0 86 60'], { keep: [10, 0, 20, 0], at: [6, 0, 70, 60] }),
  shape('Sequential access storage', 'magnetic tape,reel,flowchart', [60, 60], 'M60 60H30A30 30 0 1 1 49 53.200H60Z', { square: true, at: [8, 10, 44, 40] }),
  shape('Card', 'punched card,flowchart', SIZE, 'M14 0H96V60H0V14Z', { keep: [14, 14, 0, 0], at: [0, 8, 96, 52] }),
  shape('Paper tape', 'punched tape,wave,flowchart', SIZE, 'M0 6C16 14 32 14 48 6C64 -2 80 -2 96 6V54C80 46 64 46 48 54C32 62 16 62 0 54Z', { at: [0, 12, 96, 36], points: '48 6,96 30,48 54,0 30' }),
  shape('Summing junction', 'and,circle cross,merge all,flowchart', [36, 36], ['O18 18 18', '-M5.270 5.270L30.730 30.730M30.730 5.270L5.270 30.730'], { square: true, at: 'below' }),
  shape('Or', 'circle plus,branch any,flowchart', [36, 36], ['O18 18 18', '-M18 0V36M0 18H36'], { square: true, at: 'below' }),
  shape('Collate', 'hourglass,arrange,flowchart', [48, 60], 'M0 0H48L0 60H48Z', { points: '24 0,24 60', at: 'below' }),
  shape('Sort', 'order,arrange,flowchart', [60, 72], ['M30 0L60 36L30 72L0 36Z', '-M0 36H60'], { at: 'below' }),
  shape('Extract', 'triangle up,flowchart', [60, 54], 'M30 0L60 54H0Z', { at: [12, 24, 36, 30], points: '30 0,45 27,30 54,15 27' }),
  shape('Merge', 'triangle down,storage,flowchart', [60, 54], 'M0 0H60L30 54Z', { at: [12, 0, 36, 30], points: '30 0,45 27,30 54,15 27' }),
  shape('Transmittal tape', 'triangle,send,flowchart', [60, 60], 'M0 0H60V60L42 42H0Z', { at: [0, 0, 60, 42], points: '30 0,60 30,0 21' }),
  shape('Annotation', 'comment,note,remark,flowchart', [96, 48], '-M10 0H0V48H10', { keep: [10, 0, 0, 0], fill: 'none', align: 'left', points: '0 24', at: [4, 0, 92, 48] }),
  shape('Annotation on the left', 'comment,note,remark,flowchart', [96, 48], '-M86 0H96V48H86', { keep: [0, 0, 10, 0], fill: 'none', align: 'right', points: '96 24', at: [0, 0, 92, 48] }),
]);

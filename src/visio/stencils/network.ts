// Computers and what joins them, all drawn from the front in one plain way.
import { DATE, icon, lines, solid, span, stencil, type Draw, type Extras, type Part, type Shape, type Size } from './build.ts';
import { container, PLAIN } from './frame.ts';

const DATA = { Name: '', NetworkAddress: '', Manufacturer: '', Model: '', SerialNumber: '', Location: '', Owner: '', Cost: 0, InstallationDate: DATE } as const;
const device = (name: string, words: string, of: Size, parts: readonly Part[], more: Extras = {}): Shape => icon(name, `network,computer,device,${words}`, of, parts, { size: 9, data: DATA, ...more });
const screen = (draw: string): Part => ({ fill: 'soft', draw }), lamp = (draw: Draw): Part => solid(draw, { fill: 'green' });
const cable = (name: string, words: string, more: Extras, draw: string | readonly string[] = '-M0 0H108', high = 0): Shape => span(name, `network,cable,line,${words}`, [108, high], draw, { fill: 'none', at: [6, -18, 96, 16], anchor: 'bottom', size: 9, inset: 1, margin: [0, 20, 0, 8], ...more });
const CLOUD = 'M20 45A14 14 0 0 1 8 22A12 12 0 0 1 22 10A17 17 0 0 1 52 8A13 13 0 0 1 69 21A12.500 12.500 0 0 1 64 45Z';
const person = (x: number, y: number, s = 1): string => `O${x} ${y} ${6.5 * s}M${x - 11 * s} ${y + 23 * s}V${y + 19 * s}A${11 * s} ${10 * s} 0 0 1 ${x + 11 * s} ${y + 19 * s}V${y + 23 * s}Z`;
const arrows = (y: number, isRight: boolean): string => (isRight ? `M10 ${y - 1}H42V${y - 4}L50 ${y}L42 ${y + 4}V${y + 1}H10Z` : `M50 ${y - 1}H18V${y - 4}L10 ${y}L18 ${y + 4}V${y + 1}H50Z`);

export default stencil('network', [
  device('Server', 'tower,host,machine', [36, 60], [{ draw: 'B0 0 36 60 3' }, lines('-M6 9H30M6 16H30M6 23H30'), solid('O18 48 3'), lamp('O8 38 1.800')]),
  device('Database server', 'tower,host,data,storage', [54, 60], [{ draw: 'B0 0 36 60 3' }, lines('-M6 9H30M6 16H30M6 23H30'), { fill: 'soft', draw: 'M24 38A15 5 0 0 1 54 38V54A15 5 0 0 1 24 54Z' }, lines('-M24 38A15 5 0 0 0 54 38M24 46A15 5 0 0 0 54 46')]),
  device('Web server', 'tower,host,internet,globe', [54, 60], [{ draw: 'B0 0 36 60 3' }, lines('-M6 9H30M6 16H30M6 23H30'), { fill: 'soft', draw: 'O39 44 15' }, lines(['-O39 44 6.500 15', '-M24 44H54'])]),
  device('Mail server', 'tower,host,email,envelope', [54, 60], [{ draw: 'B0 0 36 60 3' }, lines('-M6 9H30M6 16H30M6 23H30'), { fill: 'soft', draw: 'B22 36 32 21' }, lines('-M22 36L38 48L54 36')]),
  device('File server', 'tower,host,folder,share', [54, 60], [{ draw: 'B0 0 36 60 3' }, lines('-M6 9H30M6 16H30M6 23H30'), { fill: 'soft', draw: 'M22 35H33L36 38H54V58H22Z' }]),
  device('Rack server', 'blade,1u,host,flat', [72, 18], [{ draw: 'B0 0 72 18 2' }, lines('-M8 6H36M8 9H36M8 12H36'), solid('B44 6 10 6 1'), lamp('O63 9 2.200')]),
  device('Rack', 'cabinet,servers,data center', [48, 84], [{ draw: 'B0 0 48 84 2' }, { fill: 'soft', draw: ['B5 6 38 11', 'B5 20 38 11', 'B5 34 38 11', 'B5 48 38 11', 'B5 62 38 11'] }, lines('-M9 11.500H24M9 25.500H24M9 39.500H24M9 53.500H24M9 67.500H24M7 84V78M41 84V78'), lamp('O38 11.500 1.600O38 25.500 1.600O38 39.500 1.600O38 53.500 1.600O38 67.500 1.600')]),
  device('Mainframe', 'host,large,legacy', [60, 60], [{ draw: ['B0 0 38 60', 'B38 0 22 60'] }, lines(['-B6 8 26 18', '-M6 33H32M6 38H32M6 43H32', '-M44 10H54M44 15H54M44 20H54']), lamp('O49 48 2.500')]),
  device('Storage', 'disk array,san,nas,drives', [60, 48], [{ draw: 'B0 0 60 48 3' }, { fill: 'soft', draw: ['B6 6 14 26', 'B23 6 14 26', 'B40 6 14 26'] }, lines('-M10 27H16M27 27H33M44 27H50'), lamp('O9 40 1.800'), solid('B36 38.500 18 3')]),
  device('Backup', 'tape,archive,cassette', [60, 42], [{ draw: 'B0 0 60 42 3' }, { fill: 'soft', draw: ['O19 19 8', 'O41 19 8'] }, solid(['O19 19 2.500', 'O41 19 2.500']), lines('-M19 27H41M12 42L16 35H44L48 42')]),

  device('Computer', 'pc,desktop,workstation,tower,monitor', [72, 54], [{ draw: ['B0 0 50 36 2', 'B56 6 16 48 1.500', 'M20 36H30V46H20Z', 'B12 46 26 4 1'] }, screen('B4 4 42 28'), lines('-M59 12H69M59 17H69'), lamp('O64 46 1.800')]),
  device('Monitor', 'screen,display,terminal', [60, 51], [{ draw: ['B0 0 60 40 2', 'M25 40H35V47H25Z', 'B16 47 28 4 1'] }, screen('B4 4 52 32')]),
  device('Laptop', 'notebook,portable', [72, 45], [{ draw: ['B10 0 52 36 2.500', 'M2 38H70L72 42C72 44 71 45 69 45H3C1 45 0 44 0 42Z'] }, screen('B14 4 44 28'), lines('-M29 41H43')]),
  device('Tablet', 'touch,portable,pad', [42, 57], [{ draw: 'B0 0 42 57 4' }, screen('B4 5 34 43'), solid('O21 52.500 1.800')]),
  device('Smartphone', 'mobile,cell,handset,touch', [30, 57], [{ draw: 'B0 0 30 57 5' }, screen('B3 6 24 43'), solid(['B11 2.500 8 1.200', 'O15 53 1.800'])]),
  device('Smart watch', 'wearable,wrist', [30, 54], [{ draw: ['M8 13L10 0H20L22 13Z', 'M8 41L10 54H20L22 41Z', 'B2 12 26 30 6'] }, screen('B6 16 18 22 3'), lines('-M15 21V27H19')]),
  device('Desk phone', 'telephone,voip,handset', [60, 48], [{ draw: 'M8 20H52L58 44C58 46 57 48 55 48H5C3 48 2 46 2 44Z' }, { draw: 'M4 0H56C58.500 0 60 1.500 60 4V13H44V9H16V13H0V4C0 1.500 1.500 0 4 0Z' }, solid(['O22 28 2', 'O30 28 2', 'O38 28 2', 'O22 35 2', 'O30 35 2', 'O38 35 2', 'O22 42 2', 'O30 42 2', 'O38 42 2'])]),
  device('Printer', 'paper,laser,output', [60, 51], [{ fill: 'paper', draw: 'B14 0 32 20' }, { draw: 'B0 15 60 26 3' }, { fill: 'paper', draw: 'B12 32 36 19' }, lines('-M18 39H42M18 44H36'), lamp('O52 22 1.800')]),
  device('All-in-one printer', 'copier,scanner,fax,multifunction', [60, 57], [{ draw: ['B4 0 52 9 2', 'B0 9 60 40 3'] }, { fill: 'soft', draw: 'B8 15 24 9' }, { fill: 'paper', draw: 'B12 40 36 17' }, lines('-M0 31H60M18 46H42M18 51H36'), lamp('O50 19.500 2')]),
  device('Scanner', 'paper,input', [66, 30], [{ draw: ['M4 12L58 0L61 3L8 15Z', 'B0 14 66 16 3'] }, lines('-M8 14L58 14'), solid('B8 21 12 3'), lamp('O57 22.500 1.800')]),
  device('Projector', 'beamer,presentation', [60, 33], [{ draw: ['B0 0 60 27 4', 'M8 27H16L14 33H10ZM44 27H52L50 33H46Z'] }, screen('O42 13.500 9'), lines(['-O42 13.500 4.500', '-M7 9H24M7 13.500H24M7 18H24'])]),
  device('Camera', 'security,surveillance,video,cctv', [60, 42], [{ draw: ['M8 6L46 0L52 17L13 25Z', 'M49 5L58 3L60 11L52 13Z', 'M18 24L26 22L30 34H42V42H22Z'] }, lines('-M14 11L42 6.500')]),

  device('Router', 'gateway,routing,arrows', [60, 42], [{ draw: 'M0 12A30 12 0 0 1 60 12V30A30 12 0 0 1 0 30Z' }, lines('-M0 12A30 12 0 0 0 60 12'), solid(['M28.500 11V6H25L30 2.500L35 6H31.500V11ZM28.500 13V18H25L30 21.500L35 18H31.500V13Z', 'M25 11H14V8.500L7 12L14 15.500V13H25ZM35 11H46V8.500L53 12L46 15.500V13H35Z'])]),
  device('Wireless router', 'wifi,wlan,gateway,antenna', [60, 51], [{ draw: 'B0 30 60 21 3' }, lines('-M10 30V6M50 30V6', { weight: 2 }), lamp(['O10 41 2', 'O18 41 2']), solid('B34 39.500 18 3'), lines('-M22 18A11 11 0 0 1 38 18M26 23A6 6 0 0 1 34 23', { weight: 1.5 })]),
  device('Switch', 'ethernet,lan,ports,arrows', [60, 36], [{ draw: 'B0 0 60 36 3' }, solid([arrows(7, true), arrows(14.500, false), arrows(22, true), arrows(29.500, false)])]),
  device('Hub', 'ethernet,lan,ports', [66, 24], [{ draw: 'B0 0 66 24 3' }, { fill: 'soft', draw: ['B6 10 9 8', 'B18 10 9 8', 'B30 10 9 8', 'B42 10 9 8'] }, lamp(['O10.500 5.500 1.500', 'O22.500 5.500 1.500', 'O34.500 5.500 1.500']), solid('O59 14 2')]),
  device('Modem', 'dsl,cable,dial', [60, 27], [{ draw: 'B0 0 60 27 4' }, lamp(['O9 13.500 2', 'O17 13.500 2', 'O25 13.500 2']), lines('-M34 13.500C36 7 40 7 42.500 13.500C45 20 49 20 51 13.500', { weight: 1.5 })]),
  device('Access point', 'wifi,wlan,wireless', [54, 48], [{ draw: 'M4 48C4 40 14 35 27 35C40 35 50 40 50 48Z' }, lamp('O27 42 2'), lines('-M8 14A26 26 0 0 1 46 14M15 21A17 17 0 0 1 39 21M21 28A9 9 0 0 1 33 28', { weight: 2 })], { fill: 'none' }),
  device('Firewall', 'wall,bricks,security,protection', [54, 48], [{ draw: 'B0 0 54 48' }, lines('-M0 12H54M0 24H54M0 36H54M18 0V12M36 0V12M9 12V24M27 12V24M45 12V24M18 24V36M36 24V36M9 36V48M27 36V48M45 36V48')]),
  device('Load balancer', 'distribute,traffic,scale', [54, 54], [{ draw: 'O27 27 27' }, lines('-M8 27H22L38 14.300M22 27L38 39.700', { weight: 2.5 }), solid(['M45 8.500L41 19L34 10.500Z', 'M45 45.500L34 43.500L41 35Z'])]),
  device('Patch panel', 'ports,sockets,wiring', [84, 21], [{ draw: 'B0 0 84 21 2' }, { fill: 'soft', draw: Array.from({ length: 12 }, (_, i) => `B${5 + (i % 6) * 12.600} ${i < 6 ? 3 : 11.500} 10 6.500`) }]),
  device('Battery backup', 'ups,power,uninterruptible', [42, 54], [{ draw: 'B0 0 42 54 3' }, { fill: 'soft', draw: 'B7 7 28 14' }, solid('M23 26L13 40H20L18 50L29 35H22Z')]),
  device('Sensor', 'iot,thing,measure,smart', [42, 42], [{ draw: 'B9 9 24 24 3' }, lines('-M15 9V2M21 9V2M27 9V2M15 40V33M21 40V33M27 40V33M9 15H2M9 21H2M9 27H2M40 15H33M40 21H33M40 27H33'), screen('O21 21 6')]),

  device('Cloud', 'internet,wan,public', [74, 45], [{ draw: CLOUD }], { points: '37 0,71 31,37 45,6 31' }),
  device('Internet', 'globe,world,web,wan', [54, 54], [{ draw: 'O27 27 27' }, lines(['-O27 27 12 27', '-M0 27H54M4.500 12.500H49.500M4.500 41.500H49.500'])]),
  device('Satellite', 'space,orbit,wireless', [66, 48], [{ fill: 'soft', draw: ['B0 12 20 16', 'B46 12 20 16'] }, lines('-M6.700 12V28M13.300 12V28M0 20H20M52.700 12V28M59.300 12V28M46 20H66M20 20H26M40 20H46'), { draw: 'B26 8 14 24 2' }, { draw: 'M24 42A9.500 9.500 0 0 1 42 42Z' }, lines('-M33 42V47')]),
  device('Dish', 'satellite,antenna,wireless,ground station', [54, 54], [{ draw: ['M6 4C0 24 14 42 38 42Z', 'M24 40L30 41.500L34 54H12Z'] }, lines('-M22 23L36 9', { weight: 1.5 }), solid('O37 8 3'), lines('-M43 15A9.500 9.500 0 0 0 30 2M49 17A16.500 16.500 0 0 0 29 -4')]),
  device('Radio tower', 'mast,cell,mobile,antenna,wireless', [48, 60], [lines('-M24 20L12 60M24 20L36 60M20.500 32H27.500M18 41H30M15 50H33M20.500 32L30 41M27.500 32L18 41M18 41L33 50M30 41L15 50', { weight: 1.25 }), solid('O24 15 3.500'), lines('-M15 23A11 11 0 0 1 15 7M33 7A11 11 0 0 1 33 23M9 28A19 19 0 0 1 9 2M39 2A19 19 0 0 1 39 28', { weight: 1.5 })], { fill: 'none' }),
  device('Building', 'office,site,branch,company', [48, 60], [{ draw: 'B0 0 48 60' }, { fill: 'soft', draw: ['B7 7 8 8', 'B20 7 8 8', 'B33 7 8 8', 'B7 20 8 8', 'B20 20 8 8', 'B33 20 8 8', 'B7 33 8 8', 'B20 33 8 8', 'B33 33 8 8'] }, solid('B18 46 12 14')]),
  device('User', 'person,client', [42, 54], [{ draw: ['O21 13 12', 'M1 54V48C1 36 9 29 21 29C33 29 41 36 41 48V54Z'] }]),
  device('Users', 'people,group,clients,team', [66, 51], [{ fill: 'soft', draw: [person(14, 12, 1.15), person(52, 12, 1.15)] }, { draw: person(33, 15, 1.55) }]),

  container('Site', 'network,location,building,area', [216, 144], { round: 6, label: 'Site' }),
  container('Subnet', 'network,segment,zone,vlan', [216, 144], { round: 6, dash: 2, head: PLAIN, label: 'Subnet' }),
  cable('Cable', 'ethernet,copper,wire', { weight: 1.5 }),
  cable('Fiber', 'optical,fast', { weight: 1.5, line: 'amber' }),
  cable('Wireless link', 'wifi,radio,dashed', { weight: 1.5, dash: 3 }),
  cable('Long-distance link', 'lightning,wan,leased line,communication', { weight: 1.5, keep: [53, 0, 53, 0] }, '-M0 7H51L47 0L61 14L57 7H108', 14),
  span('Bus', 'network,ethernet,backbone,lan', [216, 10], 'B0 0 216 10', { fill: 'soft', cells: { Rounding: '=Height*0.5' }, points: Array.from({ length: 9 }, (_, i) => `${12 + i * 24} 0,${12 + i * 24} 10`).join(','), at: [0, -16, 216, 14], size: 9, inset: 0, margin: [0, 18, 0, 0] }),
  span('Tunnel', 'network,vpn,secure,pipe', [108, 18], ['M4 0H104A4 9 0 0 1 104 18H4A4 9 0 0 1 4 0Z', '-M104 0A4 9 0 0 0 104 18'], { keep: [8, 0, 8, 0], size: 9, label: 'VPN', at: [8, 0, 90, 18], inset: 0 }),
]);

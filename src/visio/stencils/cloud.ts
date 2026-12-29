// What there is to rent in any cloud, whoever it is that offers it: tiles with a sign on them.
import { icon, lines, solid, stencil, type Draw, type Shape } from './build.ts';
import { container, PLAIN } from './frame.ts';

const DATA = { Name: '', Kind: '', Region: '', Owner: '', Cost: 0 } as const;
// `strokes` are drawn as lines, and `full` is filled; both on a tile of 56 by 56 points.
const tile = (name: string, words: string, strokes: Draw, full?: Draw): Shape => icon(name, `cloud,service,${words}`, [56, 56], [lines(strokes, { weight: 1.75 }), ...(full ? [solid(full)] : [])], { draw: 'B0 0 56 56 8', size: 9, data: DATA });
const zone = (name: string, words: string, more: Parameters<typeof container>[3]): Shape => container(name, `cloud,area,${words}`, [216, 144], { round: 6, head: PLAIN, label: name, ...more });
const CYLINDER = ['-M14 17A14 5 0 0 1 42 17V40A14 5 0 0 1 14 40Z', '-M14 17A14 5 0 0 0 42 17'];
const CLOUD = 'M17 40A9 9 0 0 1 14 22.500A9 9 0 0 1 24 15.500A11 11 0 0 1 42 19.500A10.500 10.500 0 0 1 41 40Z';

export default stencil('cloud', [
  tile('Virtual machine', 'compute,server,instance,vm', ['-B11 13 34 23 2', '-M28 36V43M20 43H36'], 'M25 19L34 24.500L25 30Z'),
  tile('Compute', 'processor,cpu,chip', ['-B17 17 22 22 2', '-B23 23 10 10', '-M22 17V11M28 17V11M34 17V11M22 45V39M28 45V39M34 45V39M17 22H11M17 28H11M17 34H11M45 22H39M45 28H39M45 34H39']),
  tile('Function', 'serverless,lambda,code,event', '-M19 13C24 11 26 14 28 20L36 43C37 45 39 45 41 43M27 21L16 44'),
  tile('Container', 'image,box,pod', ['-M28 11L44 19V37L28 45L12 37V19Z', '-M12 19L28 27L44 19M28 27V45']),
  tile('Container cluster', 'orchestration,pods,nodes', ['-M28 9L36 13.500V22.500L28 27L20 22.500V13.500Z', '-M19 27L27 31.500V40.500L19 45L11 40.500V31.500Z', '-M37 27L45 31.500V40.500L37 45L29 40.500V31.500Z']),
  tile('Batch jobs', 'compute,jobs,tasks', ['-B11 13 22 9 1.500', '-B11 25 22 9 1.500', '-B11 37 22 9 1.500', '-M39 17H45V42H39'], 'M40 38V46L34.500 42Z'),
  tile('Automatic scaling', 'grow,elastic,arrows', ['-B21 21 14 14 1.500', '-M17 17L11 11M39 17L45 11M17 39L11 45M39 39L45 45', '-M11 17V11H17M39 11H45V17M11 39V45H17M39 45H45V39']),

  tile('Object storage', 'bucket,files,blob', ['-M12 15A16 5 0 0 1 44 15A16 5 0 0 1 12 15Z', '-M12 15L16.500 42A11.500 4 0 0 0 39.500 42L44 15']),
  tile('Block storage', 'disk,drive,volume', ['-B12 12 32 32 3', '-O28 26 9', '-M12 38H44'], ['O28 26 2.500', 'O39 41 1.300']),
  tile('File storage', 'folder,share', ['-M11 41V15H23L27 19H45V41Z', '-M11 24H45']),
  tile('Archive', 'cold storage,box,backup', ['-B11 13 34 9 1', '-M14 22V43H42V22M23 28H33']),
  tile('Database', 'sql,relational,tables', [...CYLINDER, '-M14 25A14 5 0 0 0 42 25M14 32.500A14 5 0 0 0 42 32.500']),
  tile('Document database', 'nosql,json,key value', [...CYLINDER, '-M25 26C22 26 24 31 21.500 32C24 33 22 38 25 38M31 26C34 26 32 31 34.500 32C32 33 34 38 31 38']),
  tile('Cache', 'fast,memory,in-memory', CYLINDER, 'M30 24L21.500 34H27L25.500 41.500L34.500 31H29Z'),
  tile('Data warehouse', 'analytics,big data', ['-M10 23L28 11L46 23V45H10Z', '-B17 28 9 7', '-B17 37.500 9 7.500', '-B30 37.500 9 7.500']),
  tile('Data lake', 'raw data,big data,waves', ['-M10 24C14 20 18 20 22 24C26 28 30 28 34 24C38 20 42 20 46 24', '-M10 32C14 28 18 28 22 32C26 36 30 36 34 32C38 28 42 28 46 32', '-M10 40C14 36 18 36 22 40C26 44 30 44 34 40C38 36 42 36 46 40'], 'M28 9L33 16H30V20H26V16H23Z'),

  tile('Queue', 'messages,waiting line,decouple', ['-B9 19 9 18 1', '-B21 19 9 18 1', '-B33 19 9 18 1', '-M42 28H48']),
  tile('Topic', 'publish,subscribe,messages,notifications', ['-O15 28 5', '-O41 14 4.500', '-O41 28 4.500', '-O41 42 4.500', '-M20 28H36.500M19 24.700L37 16.200M19 31.300L37 39.800']),
  tile('Event bus', 'events,routing', ['-M9 28H47M16 28V17M28 28V17M40 28V17M22 28V39M34 28V39'], ['O16 14 3.500', 'O28 14 3.500', 'O40 14 3.500', 'O22 42 3.500', 'O34 42 3.500']),
  tile('Stream', 'events,real time,data', '-M10 18H30M36 18H46M10 28H18M24 28H46M10 38H34M40 38H46', ['O33 18 2.500', 'O21 28 2.500', 'O37 38 2.500']),
  tile('Workflow', 'steps,orchestration,process', ['-B10 11 12 10 1.500', '-B34 23 12 10 1.500', '-B10 35 12 10 1.500', '-M22 16H28V40H22M28 28H34']),
  tile('Schedule', 'timer,cron,clock', ['-O28 28 17', '-M28 17V28L36 33']),

  tile('API gateway', 'interface,entry,endpoints', ['-M20 15L10 28L20 41M36 15L46 28L36 41'], ['O22 28 2.300', 'O28 28 2.300', 'O34 28 2.300']),
  tile('Load balancer', 'distribute,traffic', ['-O14 28 4.500', '-M18.500 28H40M18.500 28H24L34 15H40M24 28L34 41H40'], ['M46 15L39 11V19Z', 'M46 28L39 24V32Z', 'M46 41L39 37V45Z']),
  tile('Name service', 'dns,domain,address', ['-O28 28 17', '-O28 28 7.500 17', '-M11 28H45M14 19H42M14 37H42']),
  tile('Content delivery', 'cdn,edge,fast,global', ['-O28 28 6', '-M28 22V14M28 34V42M22 28H14M34 28H42M23.800 23.800L17.500 17.500M32.200 32.200L38.500 38.500M32.200 23.800L38.500 17.500M23.800 32.200L17.500 38.500'], ['O28 11.500 2.500', 'O28 44.500 2.500', 'O11.500 28 2.500', 'O44.500 28 2.500', 'O15.800 15.800 2.500', 'O40.200 40.200 2.500', 'O40.200 15.800 2.500', 'O15.800 40.200 2.500']),
  tile('Firewall', 'security,wall,protection', '-B11 13 34 30M11 23H45M11 33H45M22 13V23M34 13V23M16 23V33M28 23V33M40 23V33M22 33V43M34 33V43'),
  tile('VPN gateway', 'tunnel,private,secure,connection', ['-B18 26 20 16 2', '-M22 26V20A6 6 0 0 1 34 20V26', '-M8 34H18M38 34H48'], 'O28 34 2.500'),
  tile('Private link', 'connection,peering,chain', ['-M26 20L30 16A7.500 7.500 0 0 1 40.500 26.500L36 31M30 36L26 40A7.500 7.500 0 0 1 15.500 29.500L20 25', '-M23.500 32.500L32.500 23.500']),

  tile('Identity', 'sign in,users,access,login', ['-O28 20 7.500', '-M13 44C13 35 19 31.500 28 31.500C37 31.500 43 35 43 44Z']),
  tile('Secrets', 'key,password,credentials,vault', ['-O19 28 8', '-M27 28H46V35M39 28V34'], 'O19 28 2.500'),
  tile('Certificate', 'tls,ssl,trust,seal', ['-M30 38H10V13H46V30', '-M16 20H40M16 27H30', '-O38 35 6'], 'M34.500 41L33 48L38 45L43 48L41.500 41C39.500 42 36.500 42 34.500 41Z'),
  tile('Protection', 'security,shield,threats', ['-M28 10L43 15V27C43 37 37 43 28 46C19 43 13 37 13 27V15Z', '-M21 27.500L26.500 33L36 22.500']),
  tile('Monitoring', 'metrics,health,pulse', ['-B10 12 36 27 2', '-M14 27H21L25 19L30 33L34 27H42', '-M20 45H36']),
  tile('Logs', 'records,text,trace', ['-B14 10 28 36 2', '-M20 18H36M20 24H36M20 30H30M20 36H34']),
  tile('Alarm', 'alert,bell,notification', ['-M13 39C17 35 17 32 17 26A11 11 0 0 1 39 26C39 32 39 35 43 39Z', '-M28 15V11M24 43A4 4 0 0 0 32 43']),
  tile('Configuration', 'settings,parameters,sliders', '-M12 18H31M39 18H44M12 28H17M25 28H44M12 38H29M37 38H44', ['O35 18 4', 'O21 28 4', 'O33 38 4']),

  tile('Analytics', 'report,chart,business intelligence', '-M11 11V45H45', ['B17 30 6 12', 'B26 22 6 20', 'B35 15 6 27']),
  tile('Search', 'find,index,magnifier', ['-O25 25 12', '-M33.500 33.500L45 45']),
  tile('Machine learning', 'ai,model,neural network,training', ['-M16 17L28 28L16 39M16 17V39M28 28L40 17V39Z'], ['O16 17 4', 'O16 39 4', 'O28 28 4', 'O40 17 4', 'O40 39 4']),
  tile('Email', 'mail,envelope,messages', ['-B10 15 36 26 2', '-M11 16L28 30L45 16']),
  tile('Web app', 'website,browser,page', ['-B10 12 36 32 2', '-M10 20H46'], ['O14.500 16 1.200', 'O18.500 16 1.200', 'O22.500 16 1.200']),
  tile('Mobile app', 'phone,client', ['-B18 9 20 38 3', '-M18 39H38'], 'O28 43 1.500'),
  tile('Devices', 'iot,things,sensors', ['-B22 22 12 12 1.500', '-M28 22V15M28 34V41M22 28H15M34 28H41'], ['O28 12 3', 'O28 44 3', 'O12 28 3', 'O44 28 3']),
  tile('Repository', 'source,code,version control,branch', ['-O18 14 4', '-O18 42 4', '-O38 20 4', '-M18 18V38M38 24C38 32 18 28 18 38']),
  tile('Pipeline', 'build,deploy,continuous integration', ['-O13 28 4.500', '-O28 28 4.500', '-O43 28 4.500', '-M17.500 28H23.500M32.500 28H38.500']),
  tile('Users', 'people,clients', ['-O28 21 6.500', '-M16 43C16 35 21 31 28 31C35 31 40 35 40 43Z', '-M16.500 26.500A5 5 0 1 1 19 17M9 38C9 33 11 30.500 14.500 30M39.500 26.500A5 5 0 1 0 37 17M47 38C47 33 45 30.500 41.500 30']),
  tile('On premises', 'own data center,office,building', ['-B15 10 26 36', '-M25 46V38H31V46'], ['B20 15 4 4', 'B32 15 4 4', 'B20 22 4 4', 'B32 22 4 4', 'B20 29 4 4', 'B32 29 4 4']),
  tile('Cloud', 'provider,public,private', `-${CLOUD}`),

  zone('Region', 'place,country', { dash: 2, round: 0 }),
  zone('Availability zone', 'data center,failure', { dash: 3, round: 0 }),
  zone('Virtual network', 'vpc,private,isolated', { head: { fill: 'soft', align: 'left' } }),
  zone('Subnet', 'network,segment', { draw: 'B0 0 216 144', fill: 'fill', line: 'none', head: { ...PLAIN, text: 'text' } }),
  zone('Resource group', 'project,account,together', { dash: 4 }),
]);

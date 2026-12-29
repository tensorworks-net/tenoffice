// The themes that come with this library. All of them are made for it, and so are their names.
import type { ThemeDesign } from './make.ts';

type Entry = readonly [name: string, formats: ThemeDesign['formats'], font: string, dark: string, accents: string, background?: string];
const DESIGNS: readonly Entry[] = [
  ['Plain', 'flat', 'Calibri', '1F2D42', '2F6FD0 2F8A5B AD6B12 7A5CC0 C94A4A 247F8F'],
  ['Harbor', 'soft', 'Segoe UI', '16283A', '1F5F8B 237A85 A8662A B84E3F 4C7F5A 5A6B80'],
  ['Meadow', 'outline', 'Trebuchet MS', '20301F', '3F7D4E 6F7D1C 2B7F78 9A6428 5468AE 98506C'],
  ['Ember', 'bold', 'Century Gothic', '33201B', 'BF4328 A8650F 8C2F39 5F6A4C 3D5A6C 8A4B2D'],
  ['Orchard', 'soft', 'Corbel', '33203A', '7B3F6B B84A67 4F7D40 A3651D 40719A 7D5DB8'],
  ['Slate', 'flat', 'Arial', '222B36', '4A5B70 2B6CB0 2A7A52 A2620F A13636 5F5AA8'],
  ['Candy', 'pale', 'Verdana', '2B2E3A', 'A9C7EB B5DDB2 F6D49A D9C2EC F5BDBA A6DCD8'],
  ['Ink', 'outline', 'Georgia', '111111', '2B2B2B 5A5A5A 747474 8B1E1E 3F3F3F 666666'],
  ['Terrace', 'soft', 'Cambria', '35271F', 'A4573D 736349 9C6530 55705F 86506B 4A6C7C'],
  ['Citrus', 'bold', 'Candara', '26301A', '4F7F00 B05A00 C2185B 0A7494 7B1FA2 8A6D00'],
  ['Blueprint', 'night', 'Consolas', '0C2540', '8CC0F0 9FD8CB F4D58D F2A98F C7B6E6 B5D66B', '12355B'],
  ['Midnight', 'night', 'Segoe UI', '10121B', '8FA8FF 4FC6BD F6B36A F08BB8 B79CF2 7CD79A', '1B1D2A'],
];
export const FIRST_NUMBER = 200;
export const READY: readonly ThemeDesign[] = DESIGNS.map(([name, formats, font, dark, accents, background], i) => ({ name, number: FIRST_NUMBER + i, formats, font, dark, accents: accents.split(' '), ...(background !== undefined && { background }) }));

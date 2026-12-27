// Only the optional inventory builders query the trackers. The runner uses the saved labels.
import { setTimeout as wait } from 'node:timers/promises';

interface Bug { id: number; summary: string; creation_time: string; component: string; resolution: string }
export const idsOf = (name: string): string[] => Array.from(name.matchAll(/(tdf|fdo|bnc|ooo|^n|(?:^|_)i)[-_#]?(\d{4,6})(?!\d)/ig), (match) => {
  const prefix = match[1]!.replace('_', '').toLowerCase();
  return (prefix === 'ooo' ? 'i' : prefix === 'n' ? 'bnc' : prefix) + '#' + match[2];
});

export async function bugsFor(numbers: readonly number[]): Promise<Bug[]> {
  const bugs: Bug[] = [];
  for (let i = 0; i < numbers.length; i += 120) {
    const response = await fetch('https://bugs.documentfoundation.org/rest/bug?id=' + numbers.slice(i, i + 120).join(',') +
      '&include_fields=id,summary,creation_time,component,resolution&permissive=1', { signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw Error('Bugzilla returned ' + response.status);
    bugs.push(...(await response.json() as { bugs: Bug[] }).bugs);
    await wait(700);
  }
  return bugs;
}

export function labelsOf(ids: readonly string[], lookup: ReadonlyMap<number, Bug>): Set<string> {
  const bugs = ids.flatMap((id) => /^(tdf|fdo)#/.test(id) ? lookup.get(Number(id.slice(4))) ?? [] : []);
  // The search labels aid triage. An upstream test may exercise more than the title of the bug says.
  return new Set(bugs.flatMap((b) => [b.creation_time.slice(0, 4), ...b.summary.toLowerCase().match(/\b(?:fileopen|filesave|export|import|docx?|xlsx?|xlsb|pptx?|rtf|word|excel|powerpoint|ooxml|chart|table|formula|image|text|formatting)\b/g) ?? []]));
}

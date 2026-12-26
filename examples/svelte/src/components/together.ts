// One document in several windows of a browser. Each has opened the same file and tells the others what is done to it: the changes of
// an editor are plain data, and whoever has the same ones has the same document. For people at several computers there is `collab`, with
// a server: see examples/together.
import type { Change, Editor, Version } from '@tensorworks-net/tenoffice/core/edit';

export interface Shared {
  readonly name: string;
  readonly data: Uint8Array<ArrayBuffer>;
}
type Message = { readonly asks: 'file' } | { readonly asks: 'changes'; readonly since: Version } | { readonly file: Shared } | { readonly changes: readonly Change[] };

// The file that the other windows have open.
export const fileIn = (room: string): Promise<Shared> => new Promise((done) => {
  const channel = new BroadcastChannel(room);
  channel.onmessage = ({ data: message }: MessageEvent<Message>) => {
    if (!('file' in message)) return;
    channel.close();
    done(message.file);
  };
  channel.postMessage({ asks: 'file' } satisfies Message);
});

export function share(room: string, file: Shared, editor: Editor<unknown>): () => void {
  const channel = new BroadcastChannel(room), say = (message: Message): void => { channel.postMessage(message); };
  let told = editor.version;
  channel.onmessage = ({ data: message }: MessageEvent<Message>) => {
    if ('changes' in message) editor.merge(message.changes);
    else if ('asks' in message) say(message.asks === 'file' ? { file } : { changes: editor.changes(message.since) });
  };
  const stop = editor.on(({ origin }) => {
    if (origin === 'remote') return;
    say({ changes: editor.changes(told) });
    told = editor.version;
  });
  say({ asks: 'changes', since: told });   // all that was done while this window opened the file
  return () => {
    stop();
    channel.close();
  };
}

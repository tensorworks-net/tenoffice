// The server of examples/together as a process of its own, that can be killed and started again.
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export class Program {
  readonly url: string;
  readonly said: string[] = [];            // to the errors
  readonly #port: number;
  readonly #directory: string;
  #process: ChildProcess | undefined;

  private constructor(port: number, directory: string) {
    this.#port = port;
    this.#directory = directory;
    this.url = `http://127.0.0.1:${port}`;
  }

  static async start(): Promise<Program> {
    const free = createServer().listen(0, '127.0.0.1');
    await once(free, 'listening');
    const { port } = free.address() as AddressInfo;
    free.close();
    const program = new Program(port, await mkdtemp(join(tmpdir(), 'together-')));
    await program.start();
    return program;
  }

  // Until it can be asked.
  async start(): Promise<void> {
    if (this.#process) return;
    const script = join(import.meta.dirname, '../examples/together/server.ts');
    const process = this.#process = spawn(globalThis.process.execPath, [
      '--conditions=source', '--no-warnings', script, this.#directory, '--port', `${this.#port}`,
    ]);
    process.stderr!.on('data', (text: Buffer) => { this.said.push(text.toString()); });
    await Promise.race([once(process.stdout!, 'data'), once(process, 'exit')]);
    if (process.exitCode !== null) throw new Error(`The server did not start: ${this.said.join('')}`);
  }

  // Without a warning.
  async kill(): Promise<void> {
    const process = this.#process;
    this.#process = undefined;
    if (!process || process.exitCode !== null) return;
    process.kill('SIGKILL');
    await once(process, 'exit');
  }

  async end(): Promise<void> {
    await this.kill();
    await rm(this.#directory, { recursive: true, force: true });
  }
}

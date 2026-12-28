import { fork, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CutoutReply, CutoutRequest } from './background-model.js';

export interface Cutout {
  /** WebP with a see-through background. */
  image: Buffer;
  width: number;
  height: number;
  /** How much of the picture is product, 0 to 1. */
  share: number;
}

export interface BackgroundRemover {
  remove(image: Buffer): Promise<Cutout>;
  close(): void;
}

interface RemoverOptions {
  modelPath: string;
  threads: number;
  /** Longest wait for one picture, the start of the program included. */
  timeoutMs?: number;
  /** The program stops after this long without work, which frees its memory. */
  idleMs?: number;
  start?: () => ChildProcess;
}

/** Runs `background-model.ts` when there is work. One picture at a time: the queue sees to that. */
export function createBackgroundRemover(options: RemoverOptions): BackgroundRemover {
  const { timeoutMs = 180_000, idleMs = 60_000 } = options;
  const start = options.start ?? (() => startProgram(options.modelPath, options.threads));
  let child: ChildProcess | null = null;
  let idle: NodeJS.Timeout | null = null;
  let lastId = 0;

  function stop(): void {
    if (idle) clearTimeout(idle);
    idle = null;
    const running = child;
    child = null;
    running?.kill('SIGKILL');
  }

  return {
    remove(image) {
      if (idle) clearTimeout(idle);
      idle = null;
      const program = (child ??= start());
      const id = (lastId += 1);
      return new Promise<Cutout>((resolve, reject) => {
        const finish = (): void => {
          clearTimeout(timer);
          program.off('message', onMessage);
          program.off('exit', onExit);
          program.off('error', onError);
        };
        const fail = (reason: string): void => {
          finish();
          if (child === program) stop();
          reject(new Error(reason));
        };
        const onExit = (code: number | null, signal: string | null): void =>
          fail(`background program stopped (${signal ?? `code ${code}`})`);
        const onError = (err: Error): void => fail(`background program: ${err.message}`);
        const onMessage = (reply: CutoutReply): void => {
          if (reply.id !== id) return;
          finish();
          idle = setTimeout(stop, idleMs);
          idle.unref();
          if (!reply.ok) {
            reject(new Error(`background program: ${reply.error}`));
            return;
          }
          const { cutout, width, height, share } = reply;
          resolve({ image: Buffer.from(cutout), width, height, share });
        };
        const timer = setTimeout(() => fail('background program took too long'), timeoutMs);
        program.on('message', onMessage);
        program.on('exit', onExit);
        program.on('error', onError);
        program.send({ id, image } satisfies CutoutRequest, (err) => {
          if (err) fail(`background program: ${err.message}`);
        });
      });
    },
    close: stop,
  };
}

function startProgram(modelPath: string, threads: number): ChildProcess {
  if (!existsSync(modelPath)) throw new Error(`background model file not found: ${modelPath}`);
  // `.ts` under `tsx` in development, `.js` after a build.
  const self = fileURLToPath(import.meta.url);
  const program = fileURLToPath(new URL(`./background-model${extname(self)}`, import.meta.url));
  return fork(program, [modelPath, String(threads)], {
    serialization: 'advanced',
    // Uploaded pictures are opened there, so it gets none of our keys.
    env: { PATH: process.env['PATH'], NODE_ENV: process.env['NODE_ENV'] },
  });
}

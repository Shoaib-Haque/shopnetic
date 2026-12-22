import { connect } from 'node:net';
import type { Readable } from 'node:stream';

export type ScanResult = { verdict: 'clean' } | { verdict: 'infected'; signature: string };

export interface FileScanner {
  scan(stream: Readable): Promise<ScanResult>;
}

/** Largest piece sent in one INSTREAM chunk. */
const CHUNK = 64 * 1024;

/**
 * Client of the ClamAV daemon (`clamd`) over TCP with the INSTREAM command (plan/51 DG-P6): the
 * file goes to our own scanner and nowhere else. clamd's `StreamMaxLength` must be at least the
 * largest file (500 MB), or clamd answers "size limit exceeded" and the file stays waiting.
 */
export function createClamdScanner(opts: {
  host: string;
  port: number;
  timeoutMs: number;
}): FileScanner {
  return {
    scan: (stream) =>
      new Promise<ScanResult>((resolve, reject) => {
        const socket = connect({ host: opts.host, port: opts.port });
        let reply = '';
        let settled = false;
        const fail = (err: Error): void => {
          if (settled) return;
          settled = true;
          stream.destroy();
          socket.destroy();
          reject(err);
        };
        socket.setTimeout(opts.timeoutMs, () => fail(new Error('clamd timed out')));
        socket.on('error', fail);
        socket.on('data', (d: Buffer) => {
          reply += d.toString('utf8');
        });
        socket.on('end', () => {
          if (settled) return;
          settled = true;
          const text = reply.replace(/\0/g, '').trim();
          const found = /^stream: (.+) FOUND$/.exec(text);
          if (text === 'stream: OK') resolve({ verdict: 'clean' });
          else if (found?.[1]) resolve({ verdict: 'infected', signature: found[1] });
          else reject(new Error(`clamd answered: ${text.slice(0, 120)}`));
        });
        socket.on('connect', () => {
          socket.write('zINSTREAM\0');
          stream.on('data', (chunk: Buffer | string) => {
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            for (let i = 0; i < buf.length; i += CHUNK) {
              const part = buf.subarray(i, i + CHUNK);
              const size = Buffer.alloc(4);
              size.writeUInt32BE(part.length, 0);
              if (!socket.write(Buffer.concat([size, part]))) stream.pause();
            }
          });
          socket.on('drain', () => stream.resume());
          stream.on('error', fail);
          stream.on('end', () => socket.write(Buffer.alloc(4)));
        });
      }),
  };
}

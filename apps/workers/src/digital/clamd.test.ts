import { createServer, type Server } from 'node:net';
import { Readable } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import { createClamdScanner } from './clamd.js';

/** The standard harmless test string every virus scanner reports. */
const EICAR = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';

/** A tiny clamd that speaks INSTREAM and reports the EICAR string. */
function fakeClamd(answer?: string): Promise<{ server: Server; port: number }> {
  return new Promise((resolve) => {
    const server = createServer((socket) => {
      let buf = Buffer.alloc(0);
      socket.on('data', (d: Buffer) => {
        buf = Buffer.concat([buf, d]);
        const head = 'zINSTREAM\0';
        if (buf.length < head.length) return;
        let at = head.length;
        const parts: Buffer[] = [];
        for (;;) {
          if (buf.length < at + 4) return;
          const size = buf.readUInt32BE(at);
          if (size === 0) break;
          if (buf.length < at + 4 + size) return;
          parts.push(buf.subarray(at + 4, at + 4 + size));
          at += 4 + size;
        }
        const body = Buffer.concat(parts).toString('latin1');
        socket.end(
          answer ??
            (body.includes(EICAR) ? 'stream: Eicar-Test-Signature FOUND\0' : 'stream: OK\0'),
        );
      });
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: typeof addr === 'object' && addr ? addr.port : 0 });
    });
  });
}

let open: Server | null = null;
afterEach(() => {
  open?.close();
  open = null;
});

describe('clamd client (plan/51 DG-P6)', () => {
  it('reports a clean file, also one sent in many chunks', async () => {
    const { server, port } = await fakeClamd();
    open = server;
    const scanner = createClamdScanner({ host: '127.0.0.1', port, timeoutMs: 5000 });
    const big = Buffer.alloc(300 * 1024, 7);
    await expect(scanner.scan(Readable.from([big, Buffer.from('end')]))).resolves.toEqual({
      verdict: 'clean',
    });
  });

  it('reports the test virus with its signature', async () => {
    const { server, port } = await fakeClamd();
    open = server;
    const scanner = createClamdScanner({ host: '127.0.0.1', port, timeoutMs: 5000 });
    await expect(scanner.scan(Readable.from([Buffer.from(EICAR)]))).resolves.toEqual({
      verdict: 'infected',
      signature: 'Eicar-Test-Signature',
    });
  });

  it('fails on an unknown answer and when no scanner listens', async () => {
    const { server, port } = await fakeClamd('INSTREAM size limit exceeded. ERROR\0');
    open = server;
    const scanner = createClamdScanner({ host: '127.0.0.1', port, timeoutMs: 5000 });
    await expect(scanner.scan(Readable.from([Buffer.from('x')]))).rejects.toThrow('size limit');
    const down = createClamdScanner({ host: '127.0.0.1', port: 1, timeoutMs: 2000 });
    await expect(down.scan(Readable.from([Buffer.from('x')]))).rejects.toThrow();
  });
});

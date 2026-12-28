import type { ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBackgroundRemover } from './background-remover.js';

type Behaviour = (id: number, program: EventEmitter) => void;

function setup(behaviour: Behaviour, options: { timeoutMs?: number; idleMs?: number } = {}) {
  const programs: Array<EventEmitter & { kill: ReturnType<typeof vi.fn> }> = [];
  const start = vi.fn(() => {
    const program = Object.assign(new EventEmitter(), {
      kill: vi.fn(),
      send: (request: { id: number }, done: (err: null) => void) => {
        done(null);
        behaviour(request.id, program);
      },
    });
    programs.push(program);
    return program as object as ChildProcess;
  });
  const remover = createBackgroundRemover({ modelPath: 'm', threads: 1, start, ...options });
  return { remover, start, programs };
}
const answer: Behaviour = (id, program) =>
  void program.emit('message', {
    id,
    ok: true,
    cutout: new Uint8Array([1, 2]),
    width: 10,
    height: 20,
    share: 0.4,
  });

afterEach(() => vi.useRealTimers());

describe('createBackgroundRemover (plan/54 SR9)', () => {
  it('uses one program for photo after photo, and stops it after a quiet minute', async () => {
    vi.useFakeTimers();
    const { remover, start, programs } = setup(answer);
    const first = await remover.remove(Buffer.from('a'));
    expect(first).toEqual({ image: Buffer.from([1, 2]), width: 10, height: 20, share: 0.4 });
    await remover.remove(Buffer.from('b'));
    expect(start).toHaveBeenCalledTimes(1);
    expect(programs[0]?.kill).not.toHaveBeenCalled();
    vi.advanceTimersByTime(60_000);
    expect(programs[0]?.kill).toHaveBeenCalled();
    await remover.remove(Buffer.from('c'));
    expect(start).toHaveBeenCalledTimes(2);
  });

  it('fails when the program dies, for example out of memory, and starts a new one next time', async () => {
    let dies = true;
    const { remover, start } = setup((id, program) => {
      if (dies) program.emit('exit', null, 'SIGKILL');
      else answer(id, program);
    });
    await expect(remover.remove(Buffer.from('a'))).rejects.toThrow('SIGKILL');
    dies = false;
    await expect(remover.remove(Buffer.from('a'))).resolves.toMatchObject({ share: 0.4 });
    expect(start).toHaveBeenCalledTimes(2);
  });

  it('stops a program that takes too long', async () => {
    const { remover, programs } = setup(() => undefined, { timeoutMs: 20 });
    await expect(remover.remove(Buffer.from('a'))).rejects.toThrow('too long');
    expect(programs[0]?.kill).toHaveBeenCalled();
  });

  it('passes on why a picture could not be read', async () => {
    const { remover } = setup(
      (id, program) => void program.emit('message', { id, ok: false, error: 'not a picture' }),
    );
    await expect(remover.remove(Buffer.from('a'))).rejects.toThrow('not a picture');
  });

  it('names the model file when it is missing', () => {
    const remover = createBackgroundRemover({ modelPath: '/no/such/model.onnx', threads: 1 });
    expect(() => remover.remove(Buffer.from('x'))).toThrow(
      'background model file not found: /no/such/model.onnx',
    );
  });
});

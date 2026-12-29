/**
 * Memory leak of the production server (RV-12). React ends every page render by aborting a signal
 * with an Error. V8 keeps the objects of that Error's stack frames until `stack` is read once, and
 * Node links them to the data of the other requests of that moment. So one request held the next,
 * and nothing was ever freed. Reading `stack` lets them go.
 *
 * Known upstream: react/react#37289, vercel/next.js#97351, nodejs/node#66129. Remove this when the
 * installed versions have the fix and a load of 20 visitors at once keeps the memory flat.
 */
export function releaseAbortReasons(target: Pick<AbortController, 'abort'>): void {
  const abort = target.abort;
  target.abort = function (this: AbortController, ...args: [reason?: unknown]) {
    abort.apply(this, args);
    const reason: unknown = this.signal.reason;
    if (reason instanceof Error) void reason.stack;
  };
}

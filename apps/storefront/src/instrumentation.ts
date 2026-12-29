/** Runs once when the server starts, before the first request. */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { releaseAbortReasons } = await import('@/lib/release-abort-reason');
  releaseAbortReasons(AbortController.prototype);
}

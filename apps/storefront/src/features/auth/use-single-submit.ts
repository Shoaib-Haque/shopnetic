import { useCallback, useRef, type FormEvent } from 'react';

type Submit = (event: FormEvent) => Promise<void>;

/** One submit at a time. The busy state of the button comes too late for a second click at once. */
export function useSingleSubmit(): (submit: Submit) => Submit {
  const running = useRef(false);
  return useCallback(
    (submit) => async (event) => {
      event.preventDefault();
      if (running.current) return;
      running.current = true;
      try {
        await submit(event);
      } finally {
        running.current = false;
      }
    },
    [],
  );
}

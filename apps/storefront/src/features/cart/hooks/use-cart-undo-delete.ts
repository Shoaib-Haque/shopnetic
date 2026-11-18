'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { notify } from '@shopnetic/ui';

export interface UseCartUndoDeleteOptions {
  onCommitDelete: (id: string) => Promise<void>;
  itemTitleOf: (id: string) => string;
  removedMessage: (title: string) => string;
  restoredMessage: (title: string) => string;
  undoLabel: string;
}

export function useCartUndoDelete({
  onCommitDelete,
  itemTitleOf,
  removedMessage,
  restoredMessage,
  undoLabel,
}: UseCartUndoDeleteOptions) {
  const [pendingDeletes, setPendingDeletes] = useState<Set<string>>(new Set());
  const pendingCommitTimers = useRef<Map<string, NodeJS.Timeout>>(new Map());
  const pendingDeletesRef = useRef<Set<string>>(new Set());

  // Keep ref in sync for event listeners
  useEffect(() => {
    pendingDeletesRef.current = pendingDeletes;
  }, [pendingDeletes]);

  // Flush pending deletes on pagehide or beforeunload using keepalive fetch
  useEffect(() => {
    const flushPending = () => {
      const itemsToFlush = Array.from(pendingDeletesRef.current);
      for (const id of itemsToFlush) {
        const timer = pendingCommitTimers.current.get(id);
        if (timer) {
          clearTimeout(timer);
          pendingCommitTimers.current.delete(id);
        }
        try {
          fetch(`/api/cart/items/${id}`, {
            method: 'DELETE',
            keepalive: true,
          });
        } catch {
          // ignore background sync errors on unload
        }
      }
    };

    window.addEventListener('pagehide', flushPending);
    window.addEventListener('beforeunload', flushPending);

    return () => {
      window.removeEventListener('pagehide', flushPending);
      window.removeEventListener('beforeunload', flushPending);
      flushPending();
    };
  }, []);

  const stageDelete = useCallback(
    (id: string) => {
      const title = itemTitleOf(id);

      // Settle any previously pending delete immediately and dismiss its undo toast (P11)
      for (const [existingId, timer] of pendingCommitTimers.current.entries()) {
        if (existingId !== id) {
          clearTimeout(timer);
          pendingCommitTimers.current.delete(existingId);
          notify.dismissUndo();
          void onCommitDelete(existingId);
        }
      }

      setPendingDeletes((prev) => new Set(prev).add(id));

      const commit = async () => {
        pendingCommitTimers.current.delete(id);
        setPendingDeletes((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
        await onCommitDelete(id);
      };

      const timer = setTimeout(() => {
        void commit();
      }, 20000);
      pendingCommitTimers.current.set(id, timer);

      notify.undo(removedMessage(title), {
        undoLabel,
        undoneMessage: restoredMessage(title),
        onUndo: async () => {
          const activeTimer = pendingCommitTimers.current.get(id);
          if (activeTimer) {
            clearTimeout(activeTimer);
            pendingCommitTimers.current.delete(id);
          }
          setPendingDeletes((prev) => {
            const next = new Set(prev);
            next.delete(id);
            return next;
          });
        },
      });
    },
    [itemTitleOf, onCommitDelete, removedMessage, restoredMessage, undoLabel],
  );

  return {
    pendingDeletes,
    stageDelete,
    isPendingDelete: (id: string) => pendingDeletes.has(id),
  };
}

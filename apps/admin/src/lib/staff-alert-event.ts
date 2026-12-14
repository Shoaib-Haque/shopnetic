/**
 * The admin bell re-sends each live staff alert as a window event, so an open queue page can
 * reload itself without a socket of its own (plan/47 RT4: wallet cash-outs).
 */
export const STAFF_ALERT_EVENT = 'sn:staff-alert';

export interface StaffAlertDetail {
  /** Notification kind, e.g. `wallet.cashout_requested`; empty when the alert has none. */
  kind: string;
}

export function emitStaffAlert(kind: string | undefined): void {
  window.dispatchEvent(
    new CustomEvent<StaffAlertDetail>(STAFF_ALERT_EVENT, { detail: { kind: kind ?? '' } }),
  );
}

/** Calls `onAlert` for each live alert whose kind is in `kinds`; returns the unsubscribe. */
export function onStaffAlert(kinds: readonly string[], onAlert: () => void): () => void {
  const handler = (e: Event) => {
    if (e instanceof CustomEvent && typeof e.detail === 'object' && e.detail !== null) {
      const kind: unknown = Reflect.get(e.detail, 'kind');
      if (typeof kind === 'string' && kinds.includes(kind)) onAlert();
    }
  };
  window.addEventListener(STAFF_ALERT_EVENT, handler);
  return () => window.removeEventListener(STAFF_ALERT_EVENT, handler);
}

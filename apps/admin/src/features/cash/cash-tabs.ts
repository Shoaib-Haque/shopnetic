export const CASH_TABS = ['holders', 'handins', 'blocked'] as const;
export type CashTab = (typeof CASH_TABS)[number];

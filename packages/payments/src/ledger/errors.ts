export type LedgerErrorCode =
  | 'INVALID_AMOUNT'
  | 'UNBALANCED'
  | 'JOURNAL_MISMATCH'
  | 'ACCOUNT_MISMATCH'
  | 'NOT_FOUND'
  | 'NOT_REVERSIBLE';

/** A programming or data error in money code; never caused by user input. */
export class LedgerError extends Error {
  constructor(
    readonly code: LedgerErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'LedgerError';
  }
}

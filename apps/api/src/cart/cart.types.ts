export interface CartOwner {
  accountId: string | null;
  anonTokenHash: string | null;
}

export function getOwnerKey(owner: CartOwner): string {
  if (owner.accountId) return `account:${owner.accountId}`;
  if (owner.anonTokenHash) return `anon:${owner.anonTokenHash}`;
  return 'anonymous';
}

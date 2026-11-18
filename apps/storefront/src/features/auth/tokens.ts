import 'server-only';

export interface BuyerTokens {
  accessToken: string;
  tokenType: string;
  expiresIn: number;
}

/** Pull `data.tokens` out of a buyer login / refresh response. */
export function readTokens(body: unknown): BuyerTokens | null {
  const tokens = (body as { data?: { tokens?: Partial<BuyerTokens> } } | null)?.data?.tokens;
  if (!tokens || typeof tokens.accessToken !== 'string' || typeof tokens.expiresIn !== 'number') {
    return null;
  }
  return {
    accessToken: tokens.accessToken,
    tokenType: tokens.tokenType ?? 'Bearer',
    expiresIn: tokens.expiresIn,
  };
}

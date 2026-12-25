/** Why an invite cannot be accepted right now; message keys under `team.invitePage`. */
export type InviteProblem =
  | 'invalid'
  | 'expired'
  | 'accepted'
  | 'wrongAccount'
  | 'hasShop'
  | 'unavailable';

export function inviteProblemOf(code: string): InviteProblem | null {
  switch (code) {
    case 'INVITE_INVALID':
    case 'VALIDATION_ERROR':
      return 'invalid';
    case 'INVITE_EXPIRED':
      return 'expired';
    case 'INVITE_ALREADY_ACCEPTED':
      return 'accepted';
    case 'TEAM_INVITE_WRONG_ACCOUNT':
      return 'wrongAccount';
    case 'TEAM_ACCOUNT_HAS_SHOP':
      return 'hasShop';
    default:
      return null;
  }
}

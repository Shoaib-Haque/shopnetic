import { z } from 'zod';

/**
 * Auth contracts — shared by the API (validation at the boundary) and the
 * storefront (form validation + typed responses). One schema, both sides
 * (plan/CODING-RULES.md section P1). See plan/03-users-and-rbac.md, plan/16-security.md.
 */

export const emailSchema = z.string().trim().toLowerCase().min(3).max(254).email();

/** plan/16 section 1: length ≥ 8, max 128, no composition rules. */
export const passwordSchema = z.string().min(8).max(128);

export const registerRequestSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
});
export type RegisterRequest = z.infer<typeof registerRequestSchema>;

export const loginRequestSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(128), // don't reveal policy on login
  /**
   * plan/43 BM-D4: the buyer saw "your account is set to be deleted" and chose to sign in and keep
   * it. Without it, a scheduled account answers 409 `ACCOUNT_DELETION_SCHEDULED`.
   */
  keepAccount: z.boolean().optional(),
});
export type LoginRequest = z.infer<typeof loginRequestSchema>;

export const verifyEmailRequestSchema = z.object({
  token: z.string().min(10).max(200),
});
export type VerifyEmailRequest = z.infer<typeof verifyEmailRequestSchema>;

export const resendVerificationRequestSchema = z.object({
  email: emailSchema,
});
export type ResendVerificationRequest = z.infer<typeof resendVerificationRequestSchema>;

/** Access token only — the refresh token lives in an httpOnly cookie. */
export const authTokensSchema = z.object({
  accessToken: z.string(),
  tokenType: z.literal('Bearer'),
  expiresIn: z.number().int().positive(), // seconds
});
export type AuthTokens = z.infer<typeof authTokensSchema>;

export const sessionUserSchema = z.object({
  id: z.string(),
  email: z.string(),
  emailVerified: z.boolean(),
  /** Role keys the account currently holds (e.g. `['SUPER_ADMIN']`). Only the
   * staff plane populates this today — optional so other planes' session
   * responses aren't forced to carry an empty array they don't compute. */
  roles: z.array(z.string()).optional(),
  /** Distinct permission keys the account holds (e.g. `['report:read']`).
   * Staff plane populates this so UI gating uses permissions, never role names. */
  permissions: z.array(z.string()).optional(),
});
export type SessionUser = z.infer<typeof sessionUserSchema>;

export const loginResponseSchema = z.object({
  tokens: authTokensSchema,
  user: sessionUserSchema,
});
export type LoginResponse = z.infer<typeof loginResponseSchema>;

/** `register` / `resend` are deliberately uninformative (no account enumeration). */
export const registerResponseSchema = z.object({
  email: z.string(),
  verificationRequired: z.literal(true),
});
export type RegisterResponse = z.infer<typeof registerResponseSchema>;

/** Which site the links of an email lead to. The addresses themselves come from the API settings. */
export const authPortalSchema = z.enum(['storefront', 'seller']);
export type AuthPortal = z.infer<typeof authPortalSchema>;

/** RV-4: buyers and sellers. The answer is the same for every address (no account enumeration). */
export const forgotPasswordRequestSchema = z.object({
  email: emailSchema,
  portal: authPortalSchema.default('storefront'),
});
export type ForgotPasswordRequest = z.infer<typeof forgotPasswordRequestSchema>;

export const resetPasswordTokenSchema = z.string().min(10).max(200);

export const checkResetPasswordRequestSchema = z.object({ token: resetPasswordTokenSchema });
export type CheckResetPasswordRequest = z.infer<typeof checkResetPasswordRequestSchema>;

export const resetPasswordRequestSchema = z.object({
  token: resetPasswordTokenSchema,
  newPassword: passwordSchema,
  portal: authPortalSchema.default('storefront'),
});
export type ResetPasswordRequest = z.infer<typeof resetPasswordRequestSchema>;

export const changePasswordRequestSchema = z
  .object({
    currentPassword: z.string().min(1).max(128),
    newPassword: passwordSchema,
    portal: authPortalSchema.default('storefront'),
  })
  .refine((v) => v.newPassword !== v.currentPassword, {
    path: ['newPassword'],
    message: 'same_password',
  });
export type ChangePasswordRequest = z.infer<typeof changePasswordRequestSchema>;

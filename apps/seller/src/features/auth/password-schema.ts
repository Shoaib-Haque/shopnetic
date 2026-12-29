import { z } from 'zod';
import { emailSchema, passwordSchema } from '@shopnetic/contracts';

/** The forms add "Repeat" to the contract; messages are keys under `auth.password.errors`. */
const newPassword = z
  .string()
  .min(1, 'required')
  .superRefine((value, ctx) => {
    for (const issue of value ? (passwordSchema.safeParse(value).error?.issues ?? []) : []) {
      ctx.addIssue({
        code: 'custom',
        message: issue.code === 'too_big' ? 'tooLong' : 'tooShort',
      });
    }
  });
const repeat = z.string().min(1, 'repeatRequired');

export const forgotFormSchema = z.object({ email: emailSchema });
export type ForgotFormValues = z.infer<typeof forgotFormSchema>;

export const resetFormSchema = z
  .object({ newPassword, repeat })
  .refine((v) => v.newPassword === v.repeat, { path: ['repeat'], message: 'noMatch' });
export type ResetFormValues = z.infer<typeof resetFormSchema>;

export const changeFormSchema = z
  .object({
    currentPassword: z.string().min(1, 'currentRequired').max(128, 'wrongCurrent'),
    newPassword,
    repeat,
  })
  .refine((v) => v.newPassword === v.repeat, { path: ['repeat'], message: 'noMatch' })
  .refine((v) => v.newPassword !== v.currentPassword, { path: ['newPassword'], message: 'same' });
export type ChangeFormValues = z.infer<typeof changeFormSchema>;

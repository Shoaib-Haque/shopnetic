'use client';

import { forwardRef, type InputHTMLAttributes } from 'react';
import { useTranslations } from 'next-intl';
import { Field, PasswordInput } from '@shopnetic/ui';

interface PasswordFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  id: string;
  label: string;
  hint?: string;
  /** Key under `auth.password.errors`. */
  error?: string | undefined;
}

export const PasswordField = forwardRef<HTMLInputElement, PasswordFieldProps>(
  function PasswordField({ id, label, hint, error, ...input }, ref) {
    const t = useTranslations('auth');
    return (
      <Field
        label={label}
        htmlFor={id}
        hint={hint}
        error={error ? t(`password.errors.${error}`) : undefined}
      >
        <PasswordInput
          id={id}
          ref={ref}
          invalid={error !== undefined}
          showLabel={t('showPassword')}
          hideLabel={t('hidePassword')}
          {...input}
        />
      </Field>
    );
  },
);

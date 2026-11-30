import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { Store } from 'lucide-react';
import { buttonVariants } from '@shopnetic/ui';

/** Top bar for signed-out pages (login). Signed-in pages use `SellerShell`. */
export async function PublicHeader({ locale }: { locale: string }) {
  const t = await getTranslations('common');
  return (
    <header className="sticky top-0 z-40 flex h-14 items-center justify-between border-b border-border bg-background px-4 print:hidden sm:px-6">
      <Link
        href={`/${locale}`}
        className="flex items-center gap-2 font-semibold tracking-tight text-foreground"
      >
        <Store className="size-5 text-primary" aria-hidden />
        <span>{t('appName')}</span>
      </Link>
      <Link
        href={`/${locale}/login`}
        className={buttonVariants({ variant: 'outline', size: 'sm' })}
      >
        {t('login')}
      </Link>
    </header>
  );
}

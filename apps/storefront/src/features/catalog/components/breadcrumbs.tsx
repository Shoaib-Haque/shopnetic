import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { ChevronRight } from 'lucide-react';

export interface Crumb {
  label: string;
  href: string;
}

/** Visible breadcrumb trail; the last crumb is the current page (not a link). */
export async function Breadcrumbs({ items }: { items: Crumb[] }) {
  const t = await getTranslations('common');
  return (
    <nav aria-label={t('breadcrumb')} className="overflow-x-auto text-xs text-muted-foreground">
      <ol className="flex items-center gap-1.5 whitespace-nowrap">
        {items.map((c, i) => {
          const last = i === items.length - 1;
          return (
            <li key={c.href} className="flex items-center gap-1.5">
              {i > 0 && <ChevronRight className="h-3 w-3 shrink-0 opacity-60" aria-hidden="true" />}
              {last ? (
                <span aria-current="page" className="max-w-xs truncate font-medium text-foreground">
                  {c.label}
                </span>
              ) : (
                <Link href={c.href} className="hover:text-primary hover:underline">
                  {c.label}
                </Link>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

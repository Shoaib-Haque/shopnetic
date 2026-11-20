import type { ReactNode } from 'react';
import { ArrowRight } from 'lucide-react';
import { cn } from '../lib/cn';

export interface SectionHeaderAction {
  href: string;
  label: string;
}

export interface SectionHeaderProps {
  title: ReactNode;
  subtitle?: ReactNode;
  action?: SectionHeaderAction;
  as?: 'h2' | 'h3';
  className?: string;
}

/**
 * SectionHeader primitive (plan/40 section 4.2).
 * Displays a clean section title, optional subtitle, and right-aligned action link with >= 44px touch target.
 */
export function SectionHeader({
  title,
  subtitle,
  action,
  as: Heading = 'h2',
  className,
}: SectionHeaderProps) {
  return (
    <div className={cn('flex flex-wrap items-end justify-between gap-4 pb-4', className)}>
      <div className="min-w-0 flex-1">
        <Heading
          className={cn('tracking-tight text-foreground', Heading === 'h2' ? 'text-h2' : 'text-h3')}
        >
          {title}
        </Heading>
        {subtitle && <p className="mt-1 text-body-sm text-muted-foreground">{subtitle}</p>}
      </div>
      {action && (
        <a
          href={action.href}
          className="inline-flex min-h-[44px] items-center gap-1.5 text-body-sm font-medium text-primary transition-colors hover:underline"
        >
          <span>{action.label}</span>
          <ArrowRight className="size-4 shrink-0" aria-hidden="true" />
        </a>
      )}
    </div>
  );
}

import type { HTMLAttributes } from 'react';
import Link from 'next/link';
import { cn } from '../lib/cn';
import { Button } from './button';
import { buttonVariants } from './button-variants';
import {
  CartIllustration,
  SearchIllustration,
  OrdersIllustration,
  ErrorIllustration,
  NotFoundIllustration,
  OfflineIllustration,
} from '../illustrations';

export type EmptyStateIllustration =
  | 'cart'
  | 'search'
  | 'orders'
  | 'error'
  | 'notFound'
  | 'offline';

export interface EmptyStateAction {
  label: string;
  href?: string;
  onClick?: () => void;
}

export interface EmptyStateProps extends HTMLAttributes<HTMLDivElement> {
  illustration: EmptyStateIllustration;
  title: string;
  description: string;
  action?: EmptyStateAction;
  className?: string;
  /** Heading level of the title (default h3). Use h1 when the empty state *is* the page (404, error). */
  titleAs?: 'h1' | 'h2' | 'h3';
}

const ILLUSTRATIONS = {
  cart: CartIllustration,
  search: SearchIllustration,
  orders: OrdersIllustration,
  error: ErrorIllustration,
  notFound: NotFoundIllustration,
  offline: OfflineIllustration,
} as const;

/**
 * Standard EmptyState component (plan/40 section 4.3).
 * Centred layout, max-w-[28rem] (max-w-md), tokenized illustration, text-h3 title,
 * text-body-sm description, and optional primary action button/link.
 */
export function EmptyState({
  illustration,
  title,
  description,
  action,
  className,
  titleAs: Title = 'h3',
  ...props
}: EmptyStateProps) {
  const SvgComponent = ILLUSTRATIONS[illustration] ?? SearchIllustration;

  return (
    <div
      className={cn(
        'mx-auto flex max-w-md flex-col items-center justify-center p-6 text-center sm:p-8',
        className,
      )}
      {...props}
    >
      <div className="text-muted-foreground flex justify-center">
        <SvgComponent className="size-auto max-w-[160px]" />
      </div>

      <Title className="text-h3 text-foreground mt-4 font-semibold tracking-tight">{title}</Title>

      <p className="text-body-sm text-muted-foreground mt-2 max-w-sm">{description}</p>

      {action && (
        <div className="mt-6">
          {action.href ? (
            <Link href={action.href} className={buttonVariants()}>
              {action.label}
            </Link>
          ) : (
            <Button onClick={action.onClick}>{action.label}</Button>
          )}
        </div>
      )}
    </div>
  );
}

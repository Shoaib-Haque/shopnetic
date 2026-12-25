'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import type { RecoRailItem, RecoRailsQuery, SearchDocument } from '@shopnetic/contracts';
import { fetchRails } from '../reco-api';
import { railTitleValues } from '../rail-title';
import { RailSkeleton } from './rail-skeleton';
import { RecoRailView } from './reco-rail-view';

interface ClientRecoRailsProps {
  query: RecoRailsQuery;
  locale: string;
  /** Show a rail skeleton while loading (off where an empty answer is the usual case). */
  skeleton?: boolean;
  action?: (product: SearchDocument) => ReactNode;
  /** Wraps the rails (spacing), only when there are rails. */
  className?: string;
  variant?: 'card' | 'band';
  /** The redesign (plan/54): rows of colour tiles. */
  aisles?: boolean;
  /** Puts the rails (or the skeleton) in a frame that must not show when there are none (home band). */
  wrap?: (content: ReactNode) => ReactNode;
}

/**
 * plan/52 RC3: rails that need the buyer (Recently viewed, the cart, order confirmation), fetched
 * from the browser so the BFF can add the visitor cookie and the access token. A failure, an
 * offline browser or no rails render nothing (RC-T31); a new query (the cart changed) refetches.
 */
export function ClientRecoRails({
  query,
  locale,
  skeleton = false,
  action,
  className,
  variant = 'card',
  aisles = false,
  wrap = (content) => content,
}: ClientRecoRailsProps) {
  const t = useTranslations('common.reco.rails');
  const tc = useTranslations('common.carousel');
  const key = JSON.stringify(query);
  const latest = useRef(query);
  latest.current = query;
  const [state, setState] = useState<{ key: string; rails: RecoRailItem[] } | null>(null);

  useEffect(() => {
    let live = true;
    void fetchRails(latest.current).then((rails) => {
      if (live) setState({ key, rails: rails ?? [] });
    });
    return () => {
      live = false;
    };
  }, [key]);

  // A changed query keeps the old rails on screen until the new answer (no flash of a skeleton).
  if (!state) return skeleton ? wrap(<RailSkeleton label={t('loading')} aisles={aisles} />) : null;
  if (state.rails.length === 0) return null;
  return wrap(
    <div className={className}>
      {state.rails.map((item) => (
        <RecoRailView
          key={item.rail}
          item={item}
          surface={query.surface}
          locale={locale}
          labels={{
            title: t(item.titleKey, railTitleValues(item, locale)),
            prev: tc('prev'),
            next: tc('next'),
          }}
          variant={variant}
          aisles={aisles}
          {...(action ? { action } : {})}
        />
      ))}
    </div>,
  );
}

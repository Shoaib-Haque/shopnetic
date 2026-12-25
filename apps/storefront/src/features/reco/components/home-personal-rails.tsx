'use client';

import type { ReactNode } from 'react';
import { RECO_EXCLUDE_MAX } from '@shopnetic/contracts';
import { cn } from '@shopnetic/ui';
import { Container } from '@/components/layout/container';
import { useSession } from '@/features/auth/session-store';
import { ClientRecoRails } from './client-reco-rails';

interface HomePersonalRailsProps {
  locale: string;
  /** Products of the curated rails above, never repeated here (D5, RC-P11). */
  exclude: readonly string[];
  /** This band sits on the tonal background when the bands above leave it there. */
  tonal: boolean;
  /** The redesign (plan/54): full-width rows without a band. */
  aisles?: boolean;
}

/**
 * plan/52 RC-T33, RC-T59: the home page's personal rails (Recently viewed, Inspired by your
 * browsing, Buy again, Deals for you, New in your categories, Popular near you), in one band
 * between the curated rails and the general ones. Loaded in the browser so the BFF can add the
 * buyer (RC-T67). No history, the switch off or a failure → no band at all; a skeleton only for a
 * signed-in buyer, who usually has some.
 */
export function HomePersonalRails({
  locale,
  exclude,
  tonal,
  aisles = false,
}: HomePersonalRailsProps) {
  const session = useSession();
  const ids = [...new Set(exclude)].slice(0, RECO_EXCLUDE_MAX);
  return (
    <ClientRecoRails
      query={{ surface: 'home', ...(ids.length > 0 ? { exclude: ids } : {}) }}
      locale={locale}
      variant="band"
      skeleton={session.status === 'user'}
      aisles={aisles}
      {...(aisles
        ? {}
        : {
            className: 'space-y-10',
            wrap: (content: ReactNode) => (
              <section className={cn('py-6 sm:py-8', tonal && 'bg-band')}>
                <Container>{content}</Container>
              </section>
            ),
          })}
    />
  );
}

import { getTranslations } from 'next-intl/server';
import type { RecoRailItem, RecoSurface } from '@shopnetic/contracts';
import { railTitleValues } from '../rail-title';
import { RecoRailView } from './reco-rail-view';

interface ServerRecoRailsProps {
  rails: RecoRailItem[];
  surface: RecoSurface;
  locale: string;
}

/** plan/52 RC-T31: rails fetched on the server, rendered in the API's order; none → nothing. */
export async function ServerRecoRails({ rails, surface, locale }: ServerRecoRailsProps) {
  if (rails.length === 0) return null;
  const [t, tc] = await Promise.all([
    getTranslations('common.reco.rails'),
    getTranslations('common.carousel'),
  ]);
  return (
    <>
      {rails.map((item) => (
        <RecoRailView
          key={item.rail}
          item={item}
          surface={surface}
          locale={locale}
          labels={{
            title: t(item.titleKey, railTitleValues(item, locale)),
            prev: tc('prev'),
            next: tc('next'),
          }}
        />
      ))}
    </>
  );
}

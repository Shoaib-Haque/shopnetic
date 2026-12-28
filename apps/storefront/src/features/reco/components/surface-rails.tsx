import type { RecoRailItem, RecoRailsQuery } from '@shopnetic/contracts';
import { fetchRecoRails } from '../server/fetch-rails';
import { ServerRecoRails } from './server-reco-rails';

/**
 * plan/52 RC-T31, RC-T34: the rails of a surface that are the same for everyone (category best
 * sellers, searched-this-also-bought, popular right now), streamed from the server. Put it inside
 * `<Suspense fallback={<RailSkeleton …/>}>`; a failure or no rails render nothing.
 */
export async function SurfaceRails({
  query,
  locale,
  className,
  loaded,
}: {
  query: RecoRailsQuery;
  locale: string;
  className?: string;
  /** Rails the page already asked for (`settleRails`). */
  loaded?: RecoRailItem[] | Promise<RecoRailItem[]>;
}) {
  const rails = await (loaded ?? fetchRecoRails(query));
  if (rails.length === 0) return null;
  return (
    <div className={className}>
      <ServerRecoRails rails={rails} surface={query.surface} locale={locale} />
    </div>
  );
}

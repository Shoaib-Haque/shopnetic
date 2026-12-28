import 'server-only';
import { cookies } from 'next/headers';
import { isProd, serverEnv } from './server-env';

/** Whether buyers see the new storefront design; outside production the storefront's cookie counts too. */
export async function isStorefrontRedesignOn(): Promise<boolean> {
  if (!isProd) {
    const choice = (await cookies()).get('sn_redesign')?.value;
    if (choice === '1' || choice === 'true') return true;
    if (choice === '0' || choice === 'false') return false;
  }
  return serverEnv.STOREFRONT_REDESIGN === 'true';
}

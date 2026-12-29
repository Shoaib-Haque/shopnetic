import type { E2eEnv } from '../config/env.js';

export function storefrontUrl(env: E2eEnv, path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return `${env.storefrontUrl}/${env.locale}${normalized}`;
}

export function sellerUrl(env: E2eEnv, path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return `${env.sellerUrl}/${env.locale}${normalized}`;
}

export function adminUrl(env: E2eEnv, path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return `${env.adminUrl}/${env.locale}/${env.adminBasePath}${normalized}`;
}

export function pdpUrl(env: E2eEnv, slug: string = env.productSlug): string {
  return storefrontUrl(env, `/p/${encodeURIComponent(slug)}`);
}

export function extractOrderNumber(url: string): string {
  const match = /\/orders\/([^/]+)\/confirmation/.exec(url);
  const orderNumber = match?.[1];
  if (!orderNumber) {
    throw new Error(`Could not extract order number from URL: ${url}`);
  }
  return decodeURIComponent(orderNumber);
}

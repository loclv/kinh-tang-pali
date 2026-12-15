import { WEBSITE_URL } from '../../../src/lib/native/protocol';

export interface MobileAppEnvironment {
  siteUrl: string;
  scheme: 'kinhtangpali' | 'kinhtangpali-preview';
}

export function createMobileAppEnvironment(configuredSite: string | undefined, variant: string | undefined): MobileAppEnvironment {
  const configured = configuredSite ?? WEBSITE_URL;
  return {
    siteUrl: `${configured.replace(/\/+$/, '')}/`,
    scheme: variant === 'preview' ? 'kinhtangpali-preview' : 'kinhtangpali',
  };
}

/** Keep runtime validation inside App's startup error boundary. */
export function validateMobileAppSiteUrl(siteUrl: string, development: boolean): void {
  const url = new URL(siteUrl);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.hash || url.search) {
    throw new Error('Địa chỉ thư viện không hợp lệ.');
  }
  if (!development && url.protocol !== 'https:') throw new Error('Ứng dụng cần địa chỉ thư viện HTTPS.');
}

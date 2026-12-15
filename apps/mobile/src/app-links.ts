import { isTrustedPageUrl, normalizePageUrl } from '../../../src/lib/native/protocol';

const collections = '(?:dn|mn|sn|an|kn)';
const uid = '[a-z][a-z0-9.-]*';

export type PublicSharePayload = { title: string; message: string };
export type PublicSharePort = (payload: PublicSharePayload) => Promise<unknown>;

/** Share a canonical sutta URL only after checking it belongs to this site. */
export async function sharePublicPage(
  url: string,
  title: string,
  detail: string | undefined,
  siteUrl: string,
  share: PublicSharePort,
  unavailable: () => void,
): Promise<void> {
  if (!isTrustedPageUrl(url, siteUrl)) return;
  const message = [title, detail?.trim(), normalizePageUrl(url)].filter(Boolean).join('\n');
  try { await share({ title, message }); }
  catch { unavailable(); }
}

/** Map a trusted web sutta URL or this app's custom sutta URL to the canonical page. */
export function resolveReadingAppLink(value: string, siteUrl: string, scheme: string): string | null {
  try {
    const site = new URL(siteUrl);
    const input = new URL(value);
    if (isTrustedPageUrl(value, siteUrl)) {
      const basePath = site.pathname.replace(/\/+$/, '');
      const relative = basePath ? input.pathname.slice(basePath.length) : input.pathname;
      const match = relative.match(new RegExp(`^/sutta/(${collections})/(${uid})/?$`));
      return match ? new URL(`sutta/${match[1]}/${match[2]}/`, siteUrl).href : null;
    }
    if (!/^[a-z][a-z0-9+.-]*$/i.test(scheme) || input.protocol !== `${scheme}:`
      || input.username || input.password || input.port || input.search || input.hash || input.hostname !== 'sutta') return null;
    const match = input.pathname.match(new RegExp(`^/(${collections})/(${uid})/?$`));
    return match ? new URL(`sutta/${match[1]}/${match[2]}/`, siteUrl).href : null;
  } catch { return null; }
}

/**
 * Build-time configuration for the self-hosted telemetry service.
 *
 * The website reads PUBLIC_TELEMETRY_* and the Expo app reads EXPO_PUBLIC_TELEMETRY_*. The ingestion key is a shared
 * client key, not a secret: it can only seal events, and anyone can extract it from a shipped bundle. The operator's
 * admin token and the server-side keys never belong in this repository or in any client build.
 * When anything is missing or malformed, `parseTelemetryConfig` returns null and telemetry is a silent no-op.
 */
export interface TelemetryConfig {
  endpoint: string;
  /** base64url of the 32-byte AES-256 ingestion key. */
  key: string;
  kid: string;
}
export type TelemetryEnvironment = 'production' | 'staging' | 'development';
export const TELEMETRY_ENVIRONMENTS: readonly TelemetryEnvironment[] = ['production', 'staging', 'development'];

export interface RawTelemetryConfig { endpoint?: unknown; key?: unknown; kid?: unknown }

const KEY = /^[A-Za-z0-9_-]{43}$/;
const KID = /^[A-Za-z0-9_-]{1,32}$/;

export function parseTelemetryConfig(raw: RawTelemetryConfig): TelemetryConfig | null {
  const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
  const endpoint = text(raw.endpoint);
  const key = text(raw.key);
  const kid = text(raw.kid) || 'v1';
  if (!endpoint || !KEY.test(key) || !KID.test(kid)) return null;
  let url: URL;
  try { url = new URL(endpoint); } catch { return null; }
  // Production ingestion is HTTPS only, and the client refuses to send anywhere else.
  if (url.protocol !== 'https:' || !url.hostname || url.username || url.password || url.search || url.hash) return null;
  // 43 base64url characters carry 258 bits; the last character must keep the two spare bits clear for a canonical 32-byte key.
  if ('AEIMQUYcgkosw048'.indexOf(key[42]) < 0) return null;
  return { endpoint: `${url.origin}${url.pathname.replace(/\/+$/, '')}`, key, kid };
}

export function parseEnvironment(value: unknown, fallback: TelemetryEnvironment): TelemetryEnvironment {
  return typeof value === 'string' && (TELEMETRY_ENVIRONMENTS as readonly string[]).includes(value.trim())
    ? value.trim() as TelemetryEnvironment : fallback;
}

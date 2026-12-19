import { webcrypto } from 'node:crypto';
import type { Storage } from '../../src/lib/telemetry/client';

/** Test-only key from the telemetry service's cross-language vector. Never a real key. */
export const TEST_KEY = 'AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8';
export const ENDPOINT = 'https://telemetry.test';
export const APP = 'io.github.streamentry.kinhtangpali.web';
export const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export class MemoryStorage implements Storage {
  map = new Map<string, string>();
  get(key: string) { return this.map.get(key) ?? null; }
  set(key: string, value: string) { this.map.set(key, value); }
  remove(key: string) { this.map.delete(key); }
}

export const fromBase64Url = (text: string) =>
  new Uint8Array(Buffer.from(text.replace(/-/g, '+').replace(/_/g, '/'), 'base64'));

export interface DecryptedBatch {
  app: string; environment: string; platform: string;
  events: { id: string; install_id: string; session_id: string; name: string; occurred_at: number;
    props: Record<string, unknown>; metadata?: Record<string, unknown> }[];
  [key: string]: unknown;
}

/** Decrypt a request body exactly as the service does: AES-256-GCM, AAD bound to kid and path. */
export async function decryptBody(body: string, key = TEST_KEY): Promise<DecryptedBatch> {
  const outer = JSON.parse(body) as { v: number; kid: string; nonce: string; ciphertext: string };
  const imported = await webcrypto.subtle.importKey('raw', fromBase64Url(key), 'AES-GCM', false, ['decrypt']);
  const plain = await webcrypto.subtle.decrypt({
    name: 'AES-GCM', iv: fromBase64Url(outer.nonce),
    additionalData: new TextEncoder().encode(`telemetry:v1:${outer.kid}:POST:/v1/ingest`), tagLength: 128,
  }, imported, fromBase64Url(outer.ciphertext));
  return JSON.parse(new TextDecoder().decode(plain)) as DecryptedBatch;
}

export interface Sent { url: string; body: string; method: string; headers: Record<string, string>; credentials?: string }
export type Responder = (sent: Sent, index: number) => Response | Promise<Response>;

/** A recording `fetch`. Responses default to 202 accepted. */
export function fakeFetch(respond: Responder = () => new Response('{"accepted":1}', { status: 202 })) {
  const sent: Sent[] = [];
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const entry: Sent = {
      url: String(input), body: String(init?.body ?? ''), method: init?.method ?? 'GET',
      headers: (init?.headers ?? {}) as Record<string, string>, credentials: init?.credentials,
    };
    sent.push(entry);
    return respond(entry, sent.length - 1);
  }) as typeof globalThis.fetch;
  return { fetch, sent };
}

export class FakeClock {
  constructor(public time = Date.UTC(2026, 11, 14, 12, 0, 0)) {}
  now = () => this.time;
  advance(ms: number) { this.time += ms; }
}

export async function sentEvents(sent: Sent[]) {
  const batches = await Promise.all(sent.map(entry => decryptBody(entry.body)));
  return batches.flatMap(batch => batch.events);
}

/** What the service ends up with: it deduplicates on event id, so a page that raced its predecessor adds nothing. */
export async function uniqueEvents(sent: Sent[]) {
  const seen = new Map<string, Awaited<ReturnType<typeof sentEvents>>[number]>();
  for (const event of await sentEvents(sent)) if (!seen.has(event.id)) seen.set(event.id, event);
  return [...seen.values()];
}

/** The client sends 25 events per request and sends the first batch as soon as a session starts. Flush until empty. */
export async function drain(client: { flush(): Promise<void> }, rounds = 6) {
  for (let round = 0; round < rounds; round++) await client.flush();
}

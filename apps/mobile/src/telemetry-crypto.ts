import { gcm } from '@noble/ciphers/aes.js';
import type { CryptoLike } from '../../../src/lib/telemetry/client';

/** Hermes (React Native) has no WebCrypto AES-GCM. This adapter gives the shared telemetry client the four members
 * of `CryptoLike` it needs: audited pure JS AES-256-GCM from @noble/ciphers plus the platform's secure random bytes
 * (`expo-crypto` `getRandomBytes`, backed by SecRandomCopyBytes on iOS and SecureRandom on Android). It supports
 * exactly the call shape the client uses and refuses anything else. */
export interface RandomSource { getRandomBytes(count: number): Uint8Array }

/** RFC 4122 version 4, lowercase: the service rejects any other shape. */
export function uuidV4(bytes: Uint8Array): string {
  if (bytes.length !== 16) throw new Error('A UUID needs 16 random bytes');
  const b = Uint8Array.from(bytes);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const hex = Array.from(b, byte => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

interface ImportedKey { readonly raw: Uint8Array }
const isKey = (value: unknown): value is ImportedKey => typeof value === 'object' && value !== null
  && (value as ImportedKey).raw instanceof Uint8Array && (value as ImportedKey).raw.length === 32;

export function createNativeCrypto(random: RandomSource): CryptoLike {
  const bytes = (count: number): Uint8Array => {
    const out = random.getRandomBytes(count);
    if (!(out instanceof Uint8Array) || out.length !== count) throw new Error('Secure random source failed');
    return out;
  };
  return {
    randomUUID: () => uuidV4(bytes(16)),
    getRandomValues<T extends Uint8Array>(array: T): T {
      array.set(bytes(array.length));
      return array;
    },
    subtle: {
      async importKey(format, keyData, algorithm) {
        if (format !== 'raw' || algorithm !== 'AES-GCM' || keyData.length !== 32) throw new Error('Unsupported key');
        return { raw: Uint8Array.from(keyData) } satisfies ImportedKey;
      },
      async encrypt(algorithm, key, data) {
        if (algorithm.name !== 'AES-GCM' || algorithm.tagLength !== 128 || algorithm.iv.length !== 12 || !isKey(key)) {
          throw new Error('Unsupported cipher parameters');
        }
        // The result is ciphertext followed by the 16-byte tag, the same layout WebCrypto returns.
        const sealed = gcm(key.raw, algorithm.iv, algorithm.additionalData).encrypt(data);
        return sealed.buffer.slice(sealed.byteOffset, sealed.byteOffset + sealed.byteLength) as ArrayBuffer;
      },
    },
  };
}

import { gcm } from "@noble/ciphers/aes";
import { hkdf } from "@noble/hashes/hkdf";
import { sha256 } from "@noble/hashes/sha256";
import { randomBytes } from "@noble/hashes/utils";

const HKDF_INFO = new TextEncoder().encode("astral-sentinel-connector-key");

/**
 * Derive a 256-bit AES key from a passkey secret using HKDF-SHA256.
 */
export function deriveKey(passkeySecret: Uint8Array, salt: Uint8Array): Uint8Array {
  return hkdf(sha256, passkeySecret, salt, HKDF_INFO, 32);
}

/**
 * Encrypt a plaintext token using AES-256-GCM.
 * Returns base64-encoded ciphertext and IV.
 */
export function encryptToken(
  token: string,
  key: Uint8Array
): { encrypted: string; iv: string } {
  const iv = randomBytes(12);
  const plaintext = new TextEncoder().encode(token);
  const cipher = gcm(key, iv);
  const ciphertext = cipher.encrypt(plaintext);

  return {
    encrypted: Buffer.from(ciphertext).toString("base64"),
    iv: Buffer.from(iv).toString("base64"),
  };
}

/**
 * Decrypt an AES-256-GCM encrypted token.
 * Expects base64-encoded ciphertext and IV.
 */
export function decryptToken(
  encrypted: string,
  iv: string,
  key: Uint8Array
): string {
  const ciphertext = new Uint8Array(Buffer.from(encrypted, "base64"));
  const ivBytes = new Uint8Array(Buffer.from(iv, "base64"));
  const cipher = gcm(key, ivBytes);
  const plaintext = cipher.decrypt(ciphertext);

  return new TextDecoder().decode(plaintext);
}

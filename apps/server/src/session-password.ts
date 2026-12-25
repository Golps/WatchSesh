import { hex, sameHash } from './hash';

/** Salted, deliberately slow verifier. The password never enters room views. */
export type PasswordVerifier = { salt: string; hash: string };
const encode = new TextEncoder();
async function derive(password: string, salt: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', encode.encode(password), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: encode.encode(salt), iterations: 100_000 },
    key,
    256,
  );
  return hex(bits);
}
export async function protectSession(password: string): Promise<PasswordVerifier> {
  const salt = crypto.randomUUID();
  return { salt, hash: await derive(password, salt) };
}
export async function matchesPassword(
  password: string,
  verifier: PasswordVerifier,
): Promise<boolean> {
  return sameHash(await derive(password, verifier.salt), verifier.hash);
}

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
  return Array.from(new Uint8Array(bits), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
export async function protectSession(password: string): Promise<PasswordVerifier> {
  const salt = crypto.randomUUID();
  return { salt, hash: await derive(password, salt) };
}
export async function matchesPassword(
  password: string,
  verifier: PasswordVerifier,
): Promise<boolean> {
  const hash = await derive(password, verifier.salt);
  let different = 0;
  for (let i = 0; i < hash.length; i++)
    different |= hash.charCodeAt(i) ^ verifier.hash.charCodeAt(i);
  return different === 0;
}

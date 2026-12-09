type VerificationEnv = {
  TURNSTILE_SITE_KEY: string;
  TURNSTILE_SECRET_KEY: string;
  TURNSTILE_HOSTNAMES?: string;
};

/** Room creation accepts only this deployment's frontend and protected action. */
export async function passesTurnstile(token: string, env: VerificationEnv): Promise<boolean> {
  if (!token || token.length > 2048 || !env.TURNSTILE_SECRET_KEY) return false;
  const hosts = new Set(
    (env.TURNSTILE_HOSTNAMES ?? 'watchsesh.com').split(',').map((h) => h.trim()),
  );
  try {
    const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ secret: env.TURNSTILE_SECRET_KEY, response: token }),
      // Leave time to answer before the client’s 8-second request deadline.
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) return false;
    const verdict: {
      success?: unknown;
      hostname?: unknown;
      action?: unknown;
      metadata?: { result_with_testing_key?: unknown };
    } = await response.json();
    if (verdict.success !== true) return false;
    // Cloudflare's public testing pair returns example.com and no action. This
    // exception requires explicit local hosts AND both known public test keys;
    // production's default hostname policy cannot enter it.
    const localTest =
      env.TURNSTILE_SITE_KEY === '1x00000000000000000000AA' &&
      env.TURNSTILE_SECRET_KEY === '1x0000000000000000000000000000000AA' &&
      hosts.size > 0 &&
      [...hosts].every((h) => h === 'localhost' || h === '127.0.0.1');
    if (localTest) {
      return (
        verdict.hostname === 'example.com' && verdict.metadata?.result_with_testing_key === true
      );
    }
    return (
      verdict.action === 'create-room' &&
      typeof verdict.hostname === 'string' &&
      verdict.hostname.length > 0 &&
      hosts.has(verdict.hostname)
    );
  } catch {
    return false;
  }
}

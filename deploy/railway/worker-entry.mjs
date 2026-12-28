import worker from '../../apps/server/src/worker.ts';
import { updateAvailable } from './updates.ts';
export { RealtimeBudget, SeshRoom, ServiceAccess } from '../../apps/server/src/worker.ts';

// Only the existing owner endpoint reads this value. Resolve it in memory
// using workerd's environment-backed Secrets Store, never the asset tree.
const site = {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === '/api/admin/update') {
      if (request.method !== 'GET') return new Response(null, { status: 405 });
      // The owner endpoint applies its own limit and key check first.
      url.pathname = '/api/admin/access';
      const owner = await site.fetch(new Request(url, request), env, ctx);
      if (!owner.ok) return owner;
      const available = await updateAvailable(env.ASSETS);
      return Response.json({ available }, { headers: { 'Cache-Control': 'no-store' } });
    }
    if (url.pathname !== '/api/admin/access') return worker.fetch(request, env, ctx);
    let secret;
    try {
      secret = await env.OWNER_SECRET.get();
    } catch {
      return new Response(null, { status: 503 });
    }
    if (!/^[A-Za-z0-9]{32,256}$/.test(secret ?? '')) return new Response(null, { status: 503 });
    const { OWNER_SECRET: _owner, ...bindings } = env;
    return worker.fetch(request, { ...bindings, SERVICE_ADMIN_KEY: secret }, ctx);
  },
};

export default site;

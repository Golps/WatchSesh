/** Only packaged extension pages may read the authenticated call API. */
export const EXTENSION_ORIGIN =
  /^(chrome-extension|moz-extension|safari-web-extension):\/\/[a-zA-Z0-9-]+$/;

const METHODS = new Set(['GET', 'POST', 'PUT']);
const HEADERS = new Set(['authorization', 'content-type', 'x-watchsesh-access']);

/** Preflight carries no bearer token and must not wake or authorize a room. */
export function callPreflight(request: Request): Response {
  const origin = request.headers.get('Origin');
  if (!origin || !EXTENSION_ORIGIN.test(origin)) return new Response(null, { status: 403 });
  const method = request.headers.get('Access-Control-Request-Method');
  const headers = request.headers.get('Access-Control-Request-Headers');
  if (
    !method ||
    !METHODS.has(method) ||
    (headers !== null &&
      headers.split(',').some((header) => !HEADERS.has(header.trim().toLowerCase())))
  ) {
    return withCallCors(request, new Response(null, { status: 403 }));
  }
  return withCallCors(
    request,
    new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Methods': 'GET, POST, PUT',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-WatchSesh-Access',
        'Access-Control-Max-Age': '600',
        Vary: 'Access-Control-Request-Method, Access-Control-Request-Headers',
      },
    }),
  );
}

/** Preserve status and stream, including auth, budget and upstream errors. */
export function withCallCors(request: Request, response: Response): Response {
  const origin = request.headers.get('Origin');
  if (!origin || !EXTENSION_ORIGIN.test(origin)) return response;
  const readable = new Response(response.body, response);
  readable.headers.set('Access-Control-Allow-Origin', origin);
  readable.headers.append('Vary', 'Origin');
  return readable;
}

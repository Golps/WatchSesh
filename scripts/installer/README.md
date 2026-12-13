# Private installer preview

This preview is separate from the website, extension and Worker. Use only a clean, explicitly authorized Workers Free sandbox. The local preview runs on the machine with the browser. A separate HTTPS rehearsal exercises isolated sessions on a private test hostname. No account with an existing WatchSesh installation is eligible.

## How the prototype works

- Sign in to Cloudflare, approve one account, review the address, save the generated dashboard password and create the site. Only the local preview can register a missing account address, which needs separate confirmation. The dashboard password becomes the Worker's encrypted `SERVICE_ADMIN_KEY`.
- The local process handles a session-bound, single-use POST callback and S256 PKCE. Creating a new Worker needs [Workers Admin](https://developers.cloudflare.com/workers/authorization/workers/). The preview requests only `workers-scripts.admin`. This allows creating, changing and deleting Workers across the selected account. Select only the dedicated sandbox on the Cloudflare consent screen. The installer checks its exact ID and name before looking up Workers. There is no offline grant, analytics, storage of credentials, automatic update or calling setup.
- Each attempt checks for a collision, reserves a new Worker with [Create Worker](https://developers.cloudflare.com/api/workers/methods/create/) and uses its immutable ID for [version creation](https://developers.cloudflare.com/api/workers/versions/methods/create/). Asset buckets use the [temporary upload grant](https://developers.cloudflare.com/workers/static-assets/direct-upload/). Version 1 creates the three SQLite namespaces once. A generated base separates the three rate limiters in this empty test account.
- Refresh the original tab to resume while the process is running. An ambiguous reservation or deployment response permits reconciliation only. A rejected rate-limited write can be retried after rechecking identity and history. A failed site check retries public reads only. A correct instance, guest policy, matching build stamps and dashboard form plus all three matching archives are required before a link appears.
- Cancellation stops further work and requests revocation. A submitted write can still complete. The tool never deletes Workers or undoes an account address. A crash or expiry can leave a reservation. Check Workers & Pages and connected applications before restarting. Existing installations, even partial ones from a previous process, are never reused. Closing a tab does not revoke access.

## Maintainer rehearsal

1. Use a clean Node 24 machine with the repository's pinned pnpm. From this branch, build a separate checkout of the reviewed release. This uses Wrangler dry run only. Keep the resulting bundle and SHA-256 outside the web root.

   ```sh
   tool="$PWD/scripts/installer/release.mjs"
   target="$(mktemp -d)"
   git worktree add --detach "$target" 6e3a93e89e79b2ef852507357cc8099228331a06
   (cd "$target" && node "$tool")
   ```

2. In the sandbox, use a private, member-only [OAuth client](https://developers.cloudflare.com/fundamentals/oauth/create-an-oauth-client/) with authorization code, token endpoint authentication `none` and Workers Admin as its only permission. Avoid a client secret, refresh tokens and optional scopes. Use exactly one of these callbacks.
   - The default is `https://localhost:8789/callback`. Use a locally trusted certificate. Keep verification enabled.
   - For an isolated local Chromium rehearsal, register `http://127.0.0.1:8789/callback` and set `httpLoopback` to `true`. This [native loopback](https://www.rfc-editor.org/rfc/rfc8252.html#section-8.3) option is restricted to the literal IPv4 address. A secure provider can send a literal null Origin when returning to HTTP. Only the callback allows it, with a cross-site document navigation, bound cookie, single-use state and S256. The HTTPS preview and setup actions still require exact origins. Use a dedicated browser profile and stop the listener promptly, since [cookies span ports](https://www.rfc-editor.org/rfc/rfc6265.html#section-8.5).
3. In ignored `.private/installer.json`, set `environment` to `isolated`, `visibility` to `private`, `client` to the client ID, `account` and `accountName` to the approved sandbox ID and exact name, and `bundle` and `sha256` to the reviewed local file path and checksum. For HTTPS, include certificate and private key paths in `cert` and `key`. Keep tokens, client secrets and passwords out of this file. The sandbox designation is an operator assertion.
4. Start `node scripts/installer/preview.mjs` and open the printed origin. Check denial, approval, account, address, creation, dashboard unlock, a two-viewer room, chat, playback, reconnect and all downloads. Verify that any subsequent attempt refuses to reuse an existing Worker.
5. Confirm token revocation, then check [Connected Applications](https://developers.cloudflare.com/fundamentals/oauth/authorizing-an-application/#view-and-revoke-authorized-applications). If the installer is still listed, revoke just that entry and verify it disappears. Stop the local process. To take an initial sandbox installation offline, disable only that Worker's URL, verify preview URLs are off and confirm its public endpoints stop serving the site. This leaves the Worker and stored data in the account.

## Isolated HTTPS rehearsal

The separate `hosted.mjs` entry point accepts private test clients only. It binds IPv4 loopback on the configured HTTPS port. A dedicated test hostname, a browser-trusted certificate for that exact hostname, and a matching registered callback ending in `/callback` are needed for a provider trial. Do not expose the listener to the public, use a shared domain, or put request logs, redirects or caching in front of it. No proxy forwarding headers are trusted.

The operator must verify the empty Free sandbox, an already assigned workers.dev address, the private client and a reviewed 1.3.2 bundle. Use the same configuration fields in ignored `.private/hosted.json` with a canonical `hostedOrigin` such as `https://setup.watchsesh.test:8443`, no trailing slash, and no HTTP option. This example is a reserved local test name. Run `node scripts/installer/hosted.mjs` only in an approved rehearsal. A host sees the account name and exact new address before saving the password and approving creation. The server handles the temporary grant and generated owner password in memory. Nothing runs on the production Worker.

- The server requires TLS, the configured host, a secure per-browser cookie, fresh action forms, and a one-use authorization response from the exact Cloudflare dashboard origin. No opaque Origin is allowed here. It rejects callbacks and actions that belong to another browser.
- It requires [one visible account](https://developers.cloudflare.com/api/resources/accounts/methods/list/), complete pagination metadata, and an exact match of the approved name and ID. It rechecks the account directly and refuses to register an account address. The Free plan and sandbox designation are operator checks. The existing private grant was revoked before this new account-list check was developed. Do not add scopes when verification fails.
- The single process holds up to eight sessions. Each expires after 15 minutes regardless of refresh. The sign-in response has five minutes and the grant cleanup timer starts at sign-in with a ten-minute limit. Cancellation, expiry and shutdown attempt revocation. An expired browser gets recovery instructions. An unconfirmed reservation or upload needs reconciliation before another write. An explicit rate limit allows a retry after fresh checks.
- After installation the installer revokes the temporary token and checks the service, owner page and all three ZIPs against the pinned release. It withholds the dashboard link if any check fails. Rechecking the site makes no further Cloudflare writes.

Run `node --test tests/installer.test.ts tests/hosted-installer.test.ts` and `pnpm exec playwright test tests/browser/installer.spec.ts` for offline verification. The HTTPS browser test uses a temporary certificate pinned only in a disposable Chromium instance, with separate browser contexts and both hosts mapped to loopback. The consent page and Cloudflare API are fixtures. It changes no operating system trust settings and establishes no real provider approval.

## Release boundary

An earlier 1.3.1 local rehearsal used a real single-account grant and an already assigned workers.dev address. It recovered one accepted upload after a lost response. Cloudflare denied the revoked token but still listed the authorization until the operator revoked the app separately.

This preview never runs on the public site. A real hosted trial still requires a trusted HTTPS return, approved private registration and temporary authorization for a fresh sandbox. External distribution requires a separate publisher decision, an external-account trial and a recovery plan that preserves rooms and secrets. [Publisher verification](https://developers.cloudflare.com/fundamentals/oauth/create-an-oauth-client/#client-url-domain-ownership-verification) binds the client domain. Public promotion is permanent. Keep the rehearsal client private.

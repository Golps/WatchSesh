# Private installer preview

This is separate from the website, extension and Worker. It is for one supervised rehearsal on a clean, explicitly authorized Workers Free sandbox. The browser and the private installer run on the same machine. It never sends the host's Cloudflare grant or dashboard password to WatchSesh. No account with an existing WatchSesh installation is eligible.

## How the prototype works

- Sign in to Cloudflare, approve one account, review the address, save the generated dashboard password and create the site. A missing account address needs separate confirmation. The dashboard password becomes the Worker's encrypted `SERVICE_ADMIN_KEY`.
- The local process handles a session-bound, single-use POST callback and S256 PKCE. Creating a new Worker needs [Workers Admin](https://developers.cloudflare.com/workers/authorization/workers/). The preview requests only `workers-scripts.admin`. This allows creating, changing and deleting Workers across the selected account. Select only the dedicated sandbox on the Cloudflare consent screen. The installer checks its exact ID and name before looking up Workers. There is no offline grant, analytics, storage of credentials, automatic update or calling setup.
- Each attempt checks for a collision, reserves a new Worker with [Create Worker](https://developers.cloudflare.com/api/workers/methods/create/) and uses its immutable ID for [version creation](https://developers.cloudflare.com/api/workers/versions/methods/create/). Asset buckets use the [temporary upload grant](https://developers.cloudflare.com/workers/static-assets/direct-upload/). Version 1 creates the three SQLite namespaces once. A generated base separates the three rate limiters in this empty test account.
- Refresh the original tab to resume while the process is running. An ambiguous deployment response permits reconciliation only. A rejected rate-limited write can be retried after rechecking identity and history. A failed site check retries public reads only. A correct instance, guest policy, matching build stamps and dashboard form are required before a link appears.
- Cancellation stops further work and requests revocation. A submitted write can still complete. The tool never deletes Workers or undoes an account address. A crash or expiry can leave a reservation. Check Workers & Pages and connected applications before restarting. Existing installations, even partial ones from a previous process, are never reused. Closing a tab does not revoke access.

## Maintainer rehearsal

1. Use a clean Node 24 machine with the repository's pinned pnpm. From this branch, build a separate checkout of the reviewed release. This uses Wrangler dry run only. Keep the resulting bundle and SHA-256 outside the web root.

   ```sh
   tool="$PWD/scripts/installer/release.mjs"
   target="$(mktemp -d)"
   git worktree add --detach "$target" d1dff6db7a2edb1ded8c247859f7487e40d1159d
   (cd "$target" && node "$tool")
   ```

2. In the sandbox, use a private, member-only [OAuth client](https://developers.cloudflare.com/fundamentals/oauth/create-an-oauth-client/) with authorization code, token endpoint authentication `none` and Workers Admin as its only permission. Avoid a client secret, refresh tokens and optional scopes. Use exactly one of these callbacks.
   - The default is `https://localhost:8789/callback`. Use a locally trusted certificate. Keep verification enabled.
   - For an isolated local Chromium rehearsal, register `http://127.0.0.1:8789/callback` and set `httpLoopback` to `true`. This [native loopback](https://www.rfc-editor.org/rfc/rfc8252.html#section-8.3) option is restricted to the literal IPv4 address. A secure provider can send a literal null Origin when returning to HTTP. Only the callback allows it, with a cross-site document navigation, bound cookie, single-use state and S256. The HTTPS preview and setup actions still require exact origins. Use a dedicated browser profile and stop the listener promptly, since [cookies span ports](https://www.rfc-editor.org/rfc/rfc6265.html#section-8.5).
3. In ignored `.private/installer.json`, set `environment` to `isolated`, `visibility` to `private`, `client` to the client ID, `account` and `accountName` to the approved sandbox ID and exact name, and `bundle` and `sha256` to the reviewed local file path and checksum. For HTTPS, include certificate and private key paths in `cert` and `key`. Keep tokens, client secrets and passwords out of this file. The sandbox designation is an operator assertion.
4. Start `node scripts/installer/preview.mjs` and open the printed origin. Check denial, approval, account, address, creation, dashboard unlock, a two-viewer room, chat, playback, reconnect and all downloads. Verify that any subsequent attempt refuses to reuse an existing Worker.
5. Confirm token revocation, then check [Connected Applications](https://developers.cloudflare.com/fundamentals/oauth/authorizing-an-application/#view-and-revoke-authorized-applications). If the installer is still listed, revoke just that entry and verify it disappears. Stop the local process. To take an initial sandbox installation offline, disable only that Worker's URL, verify preview URLs are off and confirm its public endpoints stop serving the site. This leaves the Worker and stored data in the account.

## Release boundary

`node --test tests/installer.test.ts` covers the offline contracts. The community browser suite exercises both local callbacks with intercepted consent and simulated Cloudflare responses. A separate private rehearsal used a real single-account grant and an already assigned workers.dev address. It recovered one accepted upload after a lost response. Cloudflare denied the revoked token but still listed the authorization until the operator revoked the app separately.

This preview never runs on the public site. A hosted installer needs a reviewed HTTPS architecture, an external-account trial and a recovery plan that preserves rooms and secrets. [Publisher verification](https://developers.cloudflare.com/fundamentals/oauth/create-an-oauth-client/#client-url-domain-ownership-verification) binds the client domain. Public promotion is permanent. Keep the rehearsal client private.

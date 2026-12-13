# Private installer preview

This is separate from the website, extension and Worker. It is for one supervised rehearsal on a clean, explicitly authorized Workers Free sandbox. The browser drives a local HTTPS process. It never sends the host's Cloudflare grant or dashboard password to WatchSesh. No account with an existing WatchSesh installation is eligible.

## How the prototype works

- Sign in to Cloudflare, approve one account, review the address, save the generated dashboard password and create the site. A missing account address needs separate confirmation. The dashboard password becomes the Worker's encrypted `SERVICE_ADMIN_KEY`.
- The local process handles a session-bound, single-use POST callback and S256 PKCE. It requests only `workers-scripts.write`, which can change other Workers in that account. Configuration pins one account. There is no offline grant, analytics, storage of credentials, automatic update or calling setup.
- Each attempt checks for a collision, reserves a new Worker with [Create Worker](https://developers.cloudflare.com/api/workers/methods/create/) and uses its immutable ID for [version creation](https://developers.cloudflare.com/api/workers/versions/methods/create/). Asset buckets use the [temporary upload grant](https://developers.cloudflare.com/workers/static-assets/direct-upload/). Version 1 creates the three SQLite namespaces once. A generated base separates the three rate limiters in this empty test account.
- Refresh the original tab to resume while the process is running. An ambiguous deployment response permits reconciliation only. A rejected rate-limited write can be retried after rechecking identity and history. A failed site check retries public reads only. A correct instance, guest policy, matching build stamps and dashboard form are required before a link appears.
- Cancellation stops further work and requests revocation. A submitted write can still complete. The tool never deletes Workers or undoes an account address. A crash or expiry can leave a reservation. Check Workers & Pages and connected applications before restarting. Existing installations, even partial ones from a previous process, are never reused. Browser Back or closing a tab is not a revocation receipt.

## Maintainer rehearsal

1. Use a clean Node 24 machine with the repository's pinned pnpm. From this branch, build a separate checkout of the reviewed release. This uses Wrangler dry run only. Keep the resulting bundle and SHA-256 outside the web root.

   ```sh
   tool="$PWD/scripts/installer/release.mjs"
   target="$(mktemp -d)"
   git worktree add --detach "$target" d1dff6db7a2edb1ded8c247859f7487e40d1159d
   (cd "$target" && node "$tool")
   ```

2. The sandbox needs a private, member-only [OAuth client](https://developers.cloudflare.com/fundamentals/oauth/create-an-oauth-client/) with authorization code, token endpoint authentication `none`, exact redirect `https://localhost:8789/callback` and origin `https://localhost:8789`. Check [the scope catalog](https://developers.cloudflare.com/api/iam/oauth-scopes/methods/list/) for Workers Scripts Write. Verify that the redirect and form POST are accepted. Never enable public visibility during this rehearsal.
3. On the isolated test machine, use a locally trusted localhost certificate. Set up ignored `.private/installer.json` with `environment` set to `isolated`, `visibility` set to `private`, the public client ID in `client`, the selected sandbox ID in `account`, certificate and private key **paths** in `cert` and `key`, and the locally reviewed `bundle` path and `sha256`. No API tokens, client secrets or owner passwords belong in this file. The sandbox designation is an operator assertion.
4. Start `node scripts/installer/preview.mjs` and open `https://localhost:8789`. Verify denial and successful consent, setup from no subdomain, owner unlock, room creation, invite, two viewers, chat, reconnect and all downloads. Confirm the grant is gone. Check that a second setup stops before writing. Stop the process on completion.

## Release boundary

`node --test tests/installer.test.ts` runs the offline contracts. The normal community browser suite covers the loopback forms with an intercepted consent page. Neither proves third-party permissions, account onboarding, migrations or actual revocation. A real rehearsal has not been authorized. Approval of a production architecture and a separate update path preserving rooms and secrets are required before launch. External accounts would require publisher domain verification and irreversible public client promotion. Do not register an external client for this preview.

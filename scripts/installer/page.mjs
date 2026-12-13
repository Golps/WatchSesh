const escape = (value) =>
  value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

function button(text, action, style = 'raised tomato') {
  return `<button class="${style}" name="action" value="${action}">${text}</button>`;
}

function contents(view, ticket) {
  const form = ticket
    ? '<form method="post"><input type="hidden" name="ticket" value="' + ticket + '">'
    : '<form method="post">';
  const { stage, message, account, current, host, password, url } = view;
  const cancel = form + button('Cancel setup', 'cancel', 'quiet') + '</form>';
  if (view.addressSetup) {
    return `<h1>Choose your free address</h1>
      <p>${escape(message)}</p>
      <p>Open Workers &amp; Pages for <strong>${escape(view.expected)}</strong>. Under Your subdomain, choose a first address only if Cloudflare asks. This address applies across your account.</p>
      <a class="raised tomato" href="${view.addressSetup}" rel="noopener noreferrer" target="_blank">Open Workers &amp; Pages</a>
      <p>If you only see Change, a paid option or a different account, stop. Keep any existing address. Come back here when your address is ready and sign in again to check it.</p>
      ${form}${button('Sign in to Cloudflare', 'start', 'quiet')}</form>`;
  }
  if (stage === 'confirm') {
    const address = current
      ? '<strong>watchsesh.' + current + '.workers.dev</strong>'
      : `<label>Choose your Cloudflare address
          <input name="address" required maxlength="63" pattern="[a-z0-9](?:[a-z0-9\\-]*[a-z0-9])?"
            autocapitalize="none" autocomplete="off" placeholder="movie-club" />
          <small>Use lowercase letters, numbers and hyphens. Your choice also sets the
          workers.dev address for this Cloudflare account.</small></label>`;
    return `<h1>Where will you host?</h1>
      ${message ? '<p role="alert">' + escape(message) + '</p>' : ''}
      <p>Your Cloudflare account is <strong>${escape(account)}</strong>.</p>
      ${form}${address}${button('Review setup', 'choose')}</form>${cancel}`;
  }
  if (stage === 'save') {
    return `<h1>Save your password</h1>
      <p>Use it to open your host dashboard. Only share room invites with friends.</p>
      <details><summary>Show dashboard password</summary><code>${password}</code></details>
      <p>You’re creating <strong>${host}</strong> in ${escape(account)}.
      ${current ? '' : 'This also registers your new Cloudflare address.'}</p>
      ${form}<label><input type="checkbox" name="saved" required /> I saved my password</label>
      ${button('Create my site', 'install')}</form>${cancel}`;
  }
  if (stage === 'ready') {
    return `<h1>Your site is ready</h1><p><strong>${host}</strong></p>
      <p>Save this setup link to finish on your computer. Connect the extension, then use your saved password to create a room.</p>
      <a class="raised tomato" href="${url}" rel="noreferrer">Continue to extension setup</a>
      <p><small>Bookmark or copy this link to resume later. Share only the room invite with friends.</small></p>
      <span class="setup-url">${url}</span>`;
  }
  if (stage === 'stopping') {
    return `<h1 role="status">Ending setup</h1>
      <p>Keep this tab open while we finish checking temporary access.</p>`;
  }
  if (stage === 'busy') {
    return `<h1 role="status">${message}</h1>
      <p>Keep this tab open. We’ll check your site before you open it.</p>${cancel}`;
  }
  if (stage === 'checking' || stage === 'retry') {
    return `<h1>${stage === 'retry' ? 'Setup paused' : 'Still checking your site'}</h1>
      <p>${escape(message)}</p><p>${host}</p>
      ${form}${button(stage === 'retry' ? 'Retry setup' : 'Check again', 'install')}</form>
      ${cancel}`;
  }
  if (stage === 'waiting') {
    return (
      '<h1>Waiting for Cloudflare</h1><p>Finish signing in or cancel to try again.</p>' + cancel
    );
  }
  return `<h1>${message ? 'Setup stopped' : 'Host your movie nights'}</h1>
    ${message ? '<p role="alert">' + escape(message) + '</p>' : ''}
    <p>Get a WatchSesh link for your group. Guests just need your invite. This preview
    includes synchronized playback and chat.</p>
    ${ticket ? '<p>This private server receives temporary Cloudflare access and generates your dashboard password in memory. Use only the approved test account. You’ll need its free workers.dev address.</p>' : ''}
    <p>Choose only <strong>${escape(view.expected)}</strong>. Workers Admin allows creating, changing
    or deleting any Worker in that account. We’ll ask before creating your site and request
    token revocation when setup ends.</p>
    ${form}${button('Sign in to Cloudflare', 'start')}</form>`;
}

export function page(view, ticket) {
  const busy = ['busy', 'stopping'].includes(view.stage);
  return `<!doctype html>
<html lang="en"><head>
  <meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" />
  ${busy ? '<meta http-equiv="refresh" content="2" />' : ''}
  <title>Set up WatchSesh</title>
  <link rel="stylesheet" href="/brand.css" /><link rel="stylesheet" href="/setup.css" />
</head><body><main>
  <header><img alt="" src="/mark.svg" width="40" height="30" />WatchSesh · Private preview</header>
  ${view.warning ? '<p role="alert">We couldn’t verify token revocation. Revoke this app in Cloudflare’s Connected Applications.</p>' : ''}
  ${contents(view, ticket)}
  ${
    view.consented &&
    !view.warning &&
    ['ready', 'checking', 'cancelled', 'denied', 'blocked'].includes(view.stage)
      ? '<p><small>Cloudflare may still list this app after the token expires or is revoked. In Connected Applications, revoke only the WatchSesh installer. Your site stays in place.</small></p>'
      : ''
  }
</main></body></html>`;
}

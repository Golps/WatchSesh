// Enter only a template code proven by a clean WatchSesh deployment and public identity check.
// A blank code keeps the information screen and exposes no deployment link.
const verifiedTemplateCode: string = 'NZHDGX';

export function deploymentLink(
  origin: string,
  path: string,
  code = verifiedTemplateCode,
): string | undefined {
  if (origin !== 'https://watchsesh.com' || !/^\/host\/?$/.test(path)) return;
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{3,63}$/.test(code)) return;
  return 'https://railway.com/new/template/' + code;
}

export function enableHosting(
  root: HTMLElement,
  mobile: boolean,
  code = verifiedTemplateCode,
): HTMLAnchorElement | undefined {
  const target = deploymentLink(location.origin, location.pathname, code);
  if (!target || root.querySelector('#deploy-host')) return;

  const guide = root.querySelector<HTMLElement>('#direct-guide')!;
  const details = root.querySelector<HTMLAnchorElement>('#start-host')!;
  const deploy = document.createElement('a');
  deploy.id = 'deploy-host';
  deploy.className = details.className;
  deploy.href = target;
  deploy.target = '_blank';
  deploy.rel = 'noopener noreferrer';
  deploy.setAttribute('aria-label', 'Deploy on Railway (opens in a new tab)');
  const arrow = document.createElement('span');
  arrow.setAttribute('aria-hidden', 'true');
  arrow.textContent = '↗';
  deploy.append('Deploy on Railway ', arrow);
  details.before(deploy);
  details.className = 'text-link setup-link';
  details.textContent = 'Setup guide';
  root.querySelector('#host-description')!.textContent =
    'You’ll need a Railway account for this preview. Free includes $5 in monthly usage. Your site pauses at the limit.';

  const title = guide.querySelector<HTMLElement>('#direct-title')!;
  title.textContent = 'Your first movie night';
  const steps = document.createElement('ol');
  steps.className = 'hosting-steps';
  steps.setAttribute('role', 'list');
  const instructions = [
    [
      'Deploy once',
      'Sign in to Railway. Choose a workspace with room for one project and one volume. Select Deploy. Already hosting? Open your site instead.',
    ],
    [
      'Save your dashboard password',
      'In Railway, open WatchSesh → Variables. Save the value of SERVICE_ADMIN_KEY privately. Bookmark your new site.',
    ],
    [
      'Connect the extension',
      mobile
        ? 'On a computer, open your site. Choose Host your own → Connect this site. Install WatchSesh if needed and confirm the address.'
        : 'Choose Host your own → Connect this site. Install WatchSesh if needed and confirm your site’s address in the extension.',
    ],
    [
      'Create your first room',
      'Open Host dashboard. Enter your password in Owner key and choose Unlock. Create a room. Connect your video first, then choose Copy invite link.',
    ],
  ] as const;
  for (const [label, text] of instructions) {
    const step = document.createElement('li');
    const heading = document.createElement('strong');
    heading.textContent = label;
    const body = document.createElement('span');
    body.textContent = text;
    step.append(heading, body);
    steps.append(step);
  }
  guide.querySelector('#direct-access')!.replaceWith(steps);
  const intro = guide.querySelector('#direct-intro')!;
  const limits = guide.querySelector('#direct-limits')!;
  const pricing = guide.querySelector('#direct-pricing')!;
  const more = document.createElement('details');
  more.className = 'railway-limits';
  const summary = document.createElement('summary');
  summary.textContent = 'Free plan and limits';
  intro.remove();
  more.append(summary, limits, pricing);
  steps.after(more);
  return deploy;
}

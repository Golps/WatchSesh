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

  guide.querySelector<HTMLElement>('#direct-title')!.textContent = 'Your first movie night';
  const instructions = guide.querySelector<HTMLTemplateElement>('#hosting-instructions')!;
  guide.querySelector('#direct-access')!.replaceWith(instructions.content);
  instructions.remove();
  guide.querySelector('#direct-intro')!.remove();
  return deploy;
}

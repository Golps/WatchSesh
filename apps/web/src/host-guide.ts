// Never discover or contact a site while its address is being entered. Only
// a host's explicit click can leave this page, always for /install#host.
function setupLink(raw: string): string | null {
  const value = raw.trim();
  if (!/^https:\/\/[a-z0-9.-]+(?::\d+)?(?:\/|\/install\/?#host)?$/i.test(value)) return null;
  try {
    const site = new URL(value);
    if (
      !/^[a-z0-9.-]+\.[a-z][a-z0-9-]*$/.test(site.hostname) ||
      site.hostname.includes('..') ||
      ['watchsesh.com', 'www.watchsesh.com'].includes(site.hostname)
    )
      return null;
    return site.origin + '/install#host';
  } catch {
    return null;
  }
}

function existingSite(root: HTMLElement) {
  const form = root.querySelector<HTMLFormElement>('#host-address')!;
  const field = root.querySelector<HTMLInputElement>('#host-url')!;
  const error = root.querySelector<HTMLElement>('#host-url-error')!;
  const link = root.querySelector<HTMLAnchorElement>('#host-link')!;
  const reset = () => {
    link.hidden = true;
    link.removeAttribute('href');
    link.textContent = '';
    error.textContent = '';
    field.removeAttribute('aria-invalid');
  };
  field.addEventListener('input', reset);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    reset();
    const address = setupLink(field.value);
    if (!address) {
      error.textContent =
        'Use your own HTTPS site address or saved setup link. Open guest invites directly.';
      field.setAttribute('aria-invalid', 'true');
      field.focus();
      return;
    }
    link.href = address;
    link.textContent = 'Open ' + address;
    link.hidden = false;
    link.focus();
  });
  // A personal deployment can link straight back to its own extension setup.
  form.hidden = !root.querySelector<HTMLElement>('#continue-host')!.hidden;
  return () => {
    reset();
    field.value = '';
  };
}

// Without scripts or native dialog support, the links reach the same inline instructions.
export function initHostGuide() {
  const root = document.getElementById('host-guides')!;
  const dialog = root.querySelector<HTMLDialogElement>('#direct-preview');
  if (!dialog) return;
  const clearAddress = existingSite(root);
  for (const box of root.querySelectorAll<HTMLElement>('.host-copy')) {
    const button = box.querySelector('button')!;
    const status = box.querySelector<HTMLElement>('[role="status"]')!;
    const field = box.querySelector('textarea')!;
    if (!field.defaultValue) continue;
    button.hidden = false;
    button.addEventListener('click', async () => {
      status.textContent = '';
      try {
        await navigator.clipboard.writeText(field.defaultValue);
        status.textContent =
          field.id === 'host-prompt'
            ? 'Prompt copied. Paste it into your AI chat.'
            : 'Command copied. Paste it into Terminal.';
      } catch {
        if (!button.getClientRects().length) return;
        const details = field.closest('details');
        if (details) details.open = true;
        status.textContent = 'Copy the selected text manually.';
        field.focus();
        field.select();
      }
    });
  }
  if (typeof dialog.showModal !== 'function') return;
  const ai = document.getElementById('ai-guide')!;
  const connect = document.getElementById('finish-host')!;
  const guide = document.getElementById('direct-guide')!;
  const progress = document.getElementById('host-progress')!;
  const steps = Array.from(guide.querySelectorAll<HTMLElement>('.host-step'));
  const back = document.getElementById('host-back')!;
  const next = document.getElementById('host-next')!;
  const panels = [ai, connect, guide];
  dialog.append(...panels);
  progress.hidden = false;
  guide.querySelector<HTMLElement>('.guide-controls')!.hidden = false;
  let current = 0;
  let fromChat = false;

  const show = (panel: HTMLElement, index = 0) => {
    for (const item of panels) item.hidden = item !== panel;
    const section = panel === guide ? steps[index] : panel;
    const heading = section.querySelector('h2')!;
    if (panel === guide) {
      current = index;
      steps.forEach((step, i) => (step.hidden = index !== i));
      progress.textContent = 'Step ' + (index + 1) + ' of ' + steps.length;
      back.hidden = !index && !fromChat;
      next.textContent = section.dataset['next'] ?? 'Done';
      heading.setAttribute('aria-describedby', progress.id);
    }
    dialog.setAttribute('aria-labelledby', heading.id);
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
    heading.focus({ preventScroll: true });
  };

  for (const link of document.querySelectorAll<HTMLAnchorElement>(
    '.host-actions a, #ai-guide .guide-link',
  )) {
    const panel = panels.find((item) => '#' + item.id === link.hash);
    if (!panel) continue;
    if (!dialog.contains(link)) link.setAttribute('aria-haspopup', 'dialog');
    link.addEventListener('click', (event) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      fromChat = ai.contains(link);
      show(panel);
    });
  }
  back.addEventListener('click', () => (current ? show(guide, current - 1) : show(ai)));
  next.addEventListener('click', () => {
    if (current === steps.length - 1) dialog.close();
    else show(guide, current + 1);
  });
  dialog.addEventListener('close', () => {
    clearAddress();
    for (const detail of root.querySelectorAll('details')) detail.open = false;
    for (const status of root.querySelectorAll('[role="status"]')) status.textContent = '';
  });
  // Open a guide deep link without rewriting an invitation fragment.
  const initial = panels.find((panel) => '#' + panel.id === location.hash);
  if (initial) show(initial);
}

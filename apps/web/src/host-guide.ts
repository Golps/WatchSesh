// With no script or dialog support the two links lead to the same inline
// instructions. Keep the handoff on the host that owns the installation.
export function initHostGuide() {
  const root = document.getElementById('host-guides')!;
  const dialog = root.querySelector<HTMLDialogElement>('#direct-preview');
  if (!dialog) return;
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
  const guide = document.getElementById('direct-guide')!;
  const progress = document.getElementById('host-progress')!;
  const steps = Array.from(guide.querySelectorAll<HTMLElement>('.host-step'));
  const back = document.getElementById('host-back')!;
  const next = document.getElementById('host-next')!;
  const last = steps.length - 1;
  let current = 0;
  const previous: number[] = [];
  dialog.append(ai, guide);
  progress.hidden = false;
  guide.querySelector<HTMLElement>('.guide-controls')!.hidden = false;

  const show = (index: number) => {
    current = index;
    ai.hidden = index >= 0;
    guide.hidden = index < 0;
    const section = steps[index] ?? ai;
    steps.forEach((step, i) => (step.hidden = index !== i));
    const heading = section.querySelector('h2')!;
    progress.textContent = 'Step ' + (index + 1) + ' of ' + steps.length;
    back.hidden = !previous.length;
    next.textContent = section.dataset['next'] ?? 'Done';
    if (index >= 0) heading.setAttribute('aria-describedby', progress.id);
    dialog.setAttribute('aria-labelledby', heading.id);
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
    heading.focus({ preventScroll: true });
  };

  const advance = (index: number) => {
    if (dialog.open) previous.push(current);
    else previous.length = 0;
    show(index);
  };

  for (const link of document.querySelectorAll<HTMLAnchorElement>('.host-actions a, .guide-link')) {
    const target = link.hash.slice(1);
    if (!dialog.contains(link)) link.setAttribute('aria-haspopup', 'dialog');
    link.addEventListener('click', (event) => {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      advance(target === ai.id ? -1 : target === guide.id ? 0 : last);
    });
  }
  back.addEventListener('click', () => show(previous.pop() ?? 0));
  next.addEventListener('click', () => {
    if (current === last) dialog.close();
    else advance(current + 1);
  });
  dialog.addEventListener('close', () => {
    for (const detail of root.querySelectorAll('details')) detail.open = false;
    for (const status of root.querySelectorAll('[role="status"]')) status.textContent = '';
  });
  // Follow an explicit guide link opened in another tab without touching
  // unrelated fragments, including room invitations.
  if (location.hash === '#direct-guide') show(0);
  else if (location.hash === '#ai-guide') show(-1);
  else if (location.hash === '#finish-host') show(last);
}

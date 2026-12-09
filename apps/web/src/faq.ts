/** Native, keyboard-accessible disclosures with interruptible open/close motion. */
export function initFaq(root: HTMLElement | null): void {
  if (!root) return;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const items = [...root.querySelectorAll<HTMLDetailsElement>('details')];
  const motions = new Map<HTMLDetailsElement, Animation>();
  const expanded = new Set(items.filter((item) => item.open));

  function setExpanded(item: HTMLDetailsElement, open: boolean): void {
    const summary = item.querySelector('summary')!;
    const from = item.getBoundingClientRect().height;
    motions.get(item)?.cancel();
    motions.delete(item);
    if (open) expanded.add(item);
    else expanded.delete(item);
    summary.setAttribute('aria-expanded', String(open));
    item.dataset['expanded'] = String(open);
    item.querySelector<HTMLElement>('.faq-answer')!.inert = !open;
    // Keep the native disclosure open until its closing animation finishes.
    item.open = true;
    const to = open
      ? item.getBoundingClientRect().height
      : summary.getBoundingClientRect().height + 2;
    const finish = () => {
      item.open = open;
      item.style.overflow = '';
      motions.delete(item);
    };
    if (reduced.matches || Math.abs(from - to) < 1) return finish();
    item.style.overflow = 'hidden';
    const motion = item.animate([{ height: `${from}px` }, { height: `${to}px` }], {
      duration: open ? 420 : 340,
      easing: 'cubic-bezier(0.22, 1.12, 0.36, 1)',
    });
    motions.set(item, motion);
    motion.onfinish = finish;
  }

  for (const [index, item] of items.entries()) {
    const summary = item.querySelector('summary')!;
    const answer = item.querySelector<HTMLElement>('.faq-answer')!;
    answer.id = `faq-answer-${index}`;
    summary.setAttribute('aria-controls', answer.id);
    summary.setAttribute('aria-expanded', String(item.open));
    item.dataset['expanded'] = String(item.open);
    summary.addEventListener('click', (event) => {
      event.preventDefault();
      const open = !expanded.has(item);
      if (open) for (const other of expanded) if (other !== item) setExpanded(other, false);
      setExpanded(item, open);
    });
  }
  // Settle to the intended state when a viewport or motion preference changes.
  const settle = () => {
    for (const [item, motion] of motions) {
      motion.cancel();
      item.open = expanded.has(item);
      item.style.overflow = '';
    }
    motions.clear();
  };
  window.addEventListener('resize', settle);
  reduced.addEventListener('change', settle);
}

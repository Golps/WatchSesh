const EYE =
  '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>';
const EYE_OFF =
  '<path d="M10.6 5.1A10 10 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-2.3 3.2M6.6 6.6C3.7 8.4 2 12 2 12s3.6 7 10 7a9.6 9.6 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2M3 3l18 18"/>';

function show(input: HTMLInputElement, button: HTMLButtonElement, visible: boolean): void {
  input.type = visible ? 'text' : 'password';
  button.setAttribute('aria-pressed', String(visible));
  button.setAttribute('aria-label', visible ? 'Hide password' : 'Show password');
  button.querySelector('svg')!.innerHTML = visible ? EYE_OFF : EYE;
}

/** Adds a show/hide button inside a password field; the caret and text stay put. */
export function addReveal(input: HTMLInputElement): void {
  const wrap = document.createElement('span');
  wrap.className = 'reveal';
  input.replaceWith(wrap);
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'reveal-button';
  button.setAttribute('aria-controls', input.id);
  button.innerHTML = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"></svg>';
  wrap.append(input, button);
  show(input, button, false);
  // Keep focus in the field so typing carries on after a tap.
  button.addEventListener('pointerdown', (event) => event.preventDefault());
  button.addEventListener('click', () => {
    show(input, button, input.type === 'password');
    input.focus();
  });
}

/** Hides the password again, for when a form is reset. */
export function concealPassword(input: HTMLInputElement): void {
  const button = input.parentElement?.querySelector<HTMLButtonElement>('.reveal-button');
  if (button) show(input, button, false);
}

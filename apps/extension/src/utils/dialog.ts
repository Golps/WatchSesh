/**
 * Opens a modal dialog with focus on the dialog itself. Left to the browser,
 * showModal focuses the first control, and Safari draws its focus ring there
 * before anyone has touched anything. Tab still moves into the dialog.
 *
 * Closing a dialog gives focus back to whatever opened it; removing it from the
 * page doesn't. One that animates away is closed when its animation ends.
 */
export function openModal(dialog: HTMLDialogElement | null): void {
  if (!dialog || dialog.open) return;
  dialog.addEventListener('outroend', () => dialog.close(), { once: true });
  dialog.showModal();
  dialog.focus({ preventScroll: true });
}

/**
 * Calls `close` for a click on the backdrop around a modal dialog. A click on
 * the dialog's own padding also targets the dialog, so this checks where the
 * click landed rather than what it hit.
 */
export function onBackdrop(close: () => void): (event: MouseEvent) => void {
  return (event) => {
    const dialog = event.currentTarget as HTMLDialogElement;
    if (event.target !== dialog) return;
    const box = dialog.getBoundingClientRect();
    const inside =
      event.clientX >= box.left &&
      event.clientX <= box.right &&
      event.clientY >= box.top &&
      event.clientY <= box.bottom;
    if (!inside) close();
  };
}

// oxlint-disable-next-line import/no-unassigned-import
import '../../styles/theme.css';
import { browser } from 'wxt/browser';
import { ERRORS } from '@watchsesh/shared';
import { holdPresses } from '@watchsesh/shared/press';
import { initTheme } from '../../styles/theme.svelte';

initTheme();
holdPresses();

// Browsers don't show a permission prompt inside the call frame on the watch
// page, so the frame opens this tab once. The grant applies to the whole
// extension, and the frame notices it and joins the call by itself.
const withVideo = new URLSearchParams(location.search).get('video') === '1';
const title = document.getElementById('title')!;
const detail = document.getElementById('detail')!;
const allow = document.getElementById('allow') as HTMLButtonElement;

if (withVideo) title.textContent = 'Allow your microphone and camera';

async function request(): Promise<void> {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: withVideo });
    for (const track of stream.getTracks()) track.stop();
    title.textContent = "You're all set";
    detail.textContent = 'Head back to your sesh. The call starts on its own.';
    allow.hidden = true;
    const tab = await browser.tabs.getCurrent();
    if (tab?.id !== undefined) setTimeout(() => void browser.tabs.remove(tab.id!), 1_200);
  } catch {
    detail.textContent = `${ERRORS.C03.message} ${ERRORS.C03.fix} (C03)`;
    allow.textContent = 'Try again';
  }
}

allow.addEventListener('click', () => void request());
void request();

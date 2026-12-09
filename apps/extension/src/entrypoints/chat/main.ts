// oxlint-disable-next-line import/no-unassigned-import
import '../../styles/theme.css';
import { mount } from 'svelte';
import { holdPresses } from '@watchsesh/shared/press';
import { initTheme } from '../../styles/theme.svelte';

import { refreshViewOnHostChange } from '../../storage/host';
import ChatPanel from '../../overlay/ChatPanel.svelte';

// Embedded in the watch page by the Netflix content script (overlay/mount.ts).
refreshViewOnHostChange();
initTheme();
holdPresses();

mount(ChatPanel, { target: document.getElementById('app')! });

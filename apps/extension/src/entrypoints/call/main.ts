// oxlint-disable-next-line import/no-unassigned-import
import '../../styles/theme.css';
import { mount } from 'svelte';
import { holdPresses } from '@watchsesh/shared/press';
import { initTheme } from '../../styles/theme.svelte';

import { refreshViewOnHostChange } from '../../storage/host';
import Call from './Call.svelte';

// Embedded by the chat sidebar on the watch page; ?video=1 starts with the camera on.
refreshViewOnHostChange();
initTheme();
holdPresses();

mount(Call, {
  target: document.getElementById('app')!,
  props: { withVideo: new URLSearchParams(location.search).get('video') === '1' },
});

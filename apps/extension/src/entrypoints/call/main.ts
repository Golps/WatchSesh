// oxlint-disable-next-line import/no-unassigned-import
import '../../styles/theme.css';
import { mount } from 'svelte';
import { holdPresses } from '@watchsesh/shared/press';
import { initTheme } from '../../styles/theme.svelte';

import { refreshViewOnHostChange } from '../../storage/host';
import { readCallStart } from '../../call/frame-messages';
import Call from './Call.svelte';

refreshViewOnHostChange();
initTheme();
holdPresses();

mount(Call, {
  target: document.getElementById('app')!,
  props: { withVideo: readCallStart(window).withVideo },
});

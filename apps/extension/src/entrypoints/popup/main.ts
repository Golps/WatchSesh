// oxlint-disable-next-line import/no-unassigned-import
import '../../styles/theme.css';
import { mount } from 'svelte';
import { holdPresses } from '@watchsesh/shared/press';
import { initTheme } from '../../styles/theme.svelte';
// oxlint-disable-next-line import/no-unassigned-import
import './popup.css';
import Popup from './Popup.svelte';

initTheme();
holdPresses();

mount(Popup, { target: document.getElementById('app')! });

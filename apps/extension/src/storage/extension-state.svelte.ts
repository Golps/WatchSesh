import { chatLog, emptyChatLog } from '../sesh/chat-log';
import { emptySesh, seshState } from '../sesh/state';
import { stored } from '../utils/stored.svelte';
import { chatOpenItem } from './overlay';
import { savedName, noticeSounds, callIntent } from './settings';

export const useSesh = () => stored(seshState, emptySesh);
export const useSavedName = () => stored(savedName, null);
export const useChatLog = () => stored(chatLog, emptyChatLog);
export const useChatOpen = () => stored(chatOpenItem, true);

export const useNoticeSounds = () => stored(noticeSounds, { chat: true });
export const useCallIntent = () => stored(callIntent, null);

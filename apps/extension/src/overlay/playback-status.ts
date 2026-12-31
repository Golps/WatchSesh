import type { RoomView } from '@watchsesh/shared';

/** Two fixed lines keep room changes from moving the chat or its controls. */
export function playbackStatus(room: RoomView | null, me: string, reconnecting: boolean) {
  if (reconnecting) return { title: 'Reconnecting…', detail: 'Your draft stays here.' };
  if (!room) return { title: 'Joining…', detail: 'Getting the room ready' };

  const here = room.members.filter((member) => !member.dropped);
  if (room.timeline.hold) {
    const ads = here.filter((member) => member.wait === 'ad');
    const detail = room.members.some((member) => member.behind || member.dropped)
      ? 'Waiting to resume.'
      : 'We’ll resume together.';
    if (ads.length > 1) return { title: `Waiting for ${ads.length} ads`, detail };
    const viewer = ads[0];
    if (viewer) {
      const title = viewer.id === me ? 'Your ad is playing' : `${viewer.name}’s watching an ad`;
      return { title, detail };
    }
    if (here.some((member) => member.wait)) return { title: 'Waiting for video', detail };
    // A dropout only holds a lone viewer. A seek can also hold a larger group.
    if (here.length === 1) {
      const away = room.members.filter((member) => member.dropped);
      if (away[0]) {
        const who = away.length === 1 ? away[0].name : `${away.length} viewers`;
        return { title: 'Playback paused', detail: `${who} disconnected.` };
      }
    }
  }

  const title = here.length > 1 ? `${here.length} watching together` : '1 watching';
  if (room.control === 'everyone') return { title, detail: 'Everyone has controls' };
  if (room.hostId === me) return { title, detail: 'You control playback' };
  const host = room.members.find((member) => member.id === room.hostId);
  return { title, detail: `${host?.name ?? 'The host'} controls playback` };
}

// Stands in for the extension's call session in the demo build: the people on
// the call use generated video loops through people-cams.ts.
import { SvelteSet } from 'svelte/reactivity';
import type { UserError } from '@watchsesh/shared';
import { demoHost } from './host';

type CallPeer = {
  readonly id: string;
  readonly name: string;
  readonly muted: boolean;
  readonly cameraOn: boolean;
  readonly audio: MediaStreamTrack | null;
  readonly video: MediaStreamTrack | null;
};

export class CallSession {
  status: 'starting' | 'needs-permission' | 'unavailable' | 'live' | 'ended' = $state('starting');
  error: UserError | null = $state(null);
  muted = $state(false);
  cameraOn = $state(false);
  localVideo: MediaStreamTrack | null = $state(null);
  peers: CallPeer[] = $state([]);
  videoPaused = $state(false);
  videoPage = $state(0);
  audioBlocked = $state(false);
  peerVolumes: Record<string, number> = $state({});
  readonly speaking = { active: new SvelteSet<string>() };
  #unwatch: (() => void) | null = null;

  readonly withVideo: boolean;

  constructor(options: { withVideo: boolean }) {
    this.withVideo = options.withVideo;
    this.cameraOn = options.withVideo;
  }

  async start(): Promise<void> {
    const call = demoHost().call;
    const sync = () => {
      const feed = call.read();
      this.localVideo = this.cameraOn ? (feed.me?.video ?? null) : null;
      this.peers = feed.members.map(({ id, name, video }) => ({
        id,
        name,
        video,
        cameraOn: !!video,
        audio: null,
        muted: false,
      }));
      for (const id of this.speaking.active)
        if (!feed.speaking.includes(id)) this.speaking.active.delete(id);
      for (const id of feed.speaking) this.speaking.active.add(id);
      // Taking this viewer off the call ends it, the way hanging up would.
      this.status = feed.me ? 'live' : this.status === 'live' ? 'ended' : 'starting';
    };
    this.#unwatch = call.watch(sync);
    sync();
  }

  toggleMute(): void {
    this.muted = !this.muted;
  }

  setCamera(on: boolean): void {
    this.cameraOn = on;
    this.localVideo = on ? (demoHost().call.read().me?.video ?? null) : null;
  }

  setVideoPage(page: number): void {
    this.videoPage = page;
  }

  setPeerVolume(memberId: string, value: number): void {
    this.peerVolumes[memberId] = value;
  }

  resumeAudio(): void {}

  leave(): void {
    this.#unwatch?.();
    this.status = 'ended';
  }
}

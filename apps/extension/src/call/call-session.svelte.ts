// oxlint-disable-next-line import/no-unassigned-import
import 'webrtc-adapter';
import { getCamera, PartyTracks, type TrackMetadata } from 'partytracks/client';
import {
  BehaviorSubject,
  ReplaySubject,
  Subscription,
  combineLatest,
  distinctUntilChanged,
  of,
} from 'rxjs';
import {
  CALL_HEARTBEAT_MS,
  toUserError,
  userError,
  type CallTrack,
  type MemberCall,
  type RoomView,
  type UserError,
} from '@watchsesh/shared';

import { hostOrigin } from '../storage/host';
import { seshState, type SeshState } from '../sesh/state';
import { peopleVolumes, savePeopleVolume } from '../storage/settings';
import { requireServiceAccess } from '../utils/service-access';
import { LatestWriter } from '../utils/latest-writer';
import { SpeakingMeter } from './speaking';
import { takeCallStart } from './frame-messages';
import {
  CALL_PAGE_SIZE,
  initialQuality,
  LinkStats,
  QUALITY_SAMPLE_MS,
  stepQuality,
  VIDEO_LAYER,
  type CallQuality,
  type QualityState,
} from './quality';

// Small tiles beside the player, sent as two simulcast layers so each viewer
// receives what their link can spare next to the movie: 320x180 at about
// 150 kbps, or 160x90 at about 40 kbps. Browsers send a second layer only from
// 640x360 up, so the camera captures at that size and both layers scale down.
const CAMERA_CONSTRAINTS = { width: 640, height: 360, frameRate: 15 };
const CAMERA_ENCODINGS: RTCRtpEncodingParameters[] = [
  {
    rid: VIDEO_LAYER.high,
    scaleResolutionDownBy: 2,
    maxBitrate: 150_000,
    maxFramerate: 15,
  },
  {
    rid: VIDEO_LAYER.low,
    scaleResolutionDownBy: 4,
    maxBitrate: 40_000,
    maxFramerate: 10,
  },
];
// Plenty for clear speech, and a fraction of what the movie uses.
const MIC_ENCODINGS: RTCRtpEncodingParameters[] = [{ maxBitrate: 32_000 }];

export type CallStatus = 'starting' | 'needs-permission' | 'unavailable' | 'live' | 'ended';

export type CallPeer = {
  readonly id: string;
  readonly name: string;
  readonly muted: boolean;
  readonly cameraOn: boolean;
  readonly audio: MediaStreamTrack | null;
  readonly video: MediaStreamTrack | null;
};

type Identity = { code: string; memberId: string };

const CALL_REQUEST_TIMEOUT = 5_000;
class CallStateError extends Error {
  constructor(
    readonly retryable: boolean,
    status: number,
  ) {
    super(`Call state rejected (${status}).`);
  }
}

/**
 * One viewer's place in the sesh call. Media goes straight between this page
 * and Cloudflare Realtime SFU (via partytracks); the room only learns which
 * tracks each member sends and tells everyone else, through room snapshots.
 */
export class CallSession {
  status: CallStatus = $state('starting');
  error: UserError | null = $state(null);
  muted = $state(false);
  cameraOn = $state(false);
  localVideo: MediaStreamTrack | null = $state(null);
  peers: CallPeer[] = $state([]);
  videoPage = $state(0);
  /** How much call video this viewer receives; drops first when the movie needs the bandwidth. */
  quality: CallQuality = $state('high');
  /** Someone shows video that this viewer isn't receiving to keep the movie smooth. */
  videoPaused = $state(false);
  readonly speaking = new SpeakingMeter();

  readonly #withVideo: boolean;
  readonly #headers = new Headers();
  // Each voice has its own local volume; audio elements stay off screen.
  readonly #sinks = new Map<
    string,
    {
      memberId: string;
      element: HTMLAudioElement;
      blocked: boolean;
    }
  >();
  peerVolumes: Record<string, number> = $state({});
  audioBlocked = $state(false);
  #cameraGeneration = 0;
  #starting: AbortController | null = null;
  readonly #stateWrites = new LatestWriter<{
    identity: Identity;
    value: MemberCall | null;
    keepalive: boolean;
  }>(
    async ({ identity, value, keepalive }) => {
      if (value !== null && this.status === 'ended') return;
      await this.#putState(identity, value, keepalive);
    },
    () => {
      this.#sent = null;
      if (this.status !== 'ended' && this.error?.code !== 'C11') this.error = userError('C08');
    },
    {
      delays: [250, 1_000, 2_500],
      when: (error, { value }) =>
        !(value !== null && this.status === 'ended') &&
        (!(error instanceof CallStateError) || error.retryable),
    },
  );
  readonly #pulls = new Map<
    string,
    { track: MediaStreamTrack | null; subscription: Subscription }
  >();
  readonly #subscriptions: Subscription[] = [];
  #identity: Identity | null = null;
  #room: RoomView | null = null;
  #sent: MemberCall | null = null;
  #wanted: MemberCall | null = null;
  #stopWatching: (() => void) | null = null;
  #stopVolumes: (() => void) | null = null;
  #cameraPush: Subscription | null = null;
  #camera = getCamera({ broadcasting: true, constraints: CAMERA_CONSTRAINTS });
  #microphone: MediaStreamTrack | null = null;
  readonly #micTracks = new ReplaySubject<MediaStreamTrack>(1);
  #acquiringMic = false;
  #partyTracks: PartyTracks | null = null;
  #audio: TrackMetadata | null = null;
  #video: TrackMetadata | null = null;
  #qualityState = initialQuality();
  readonly #videoLayer$ = new BehaviorSubject<string>(VIDEO_LAYER.high);
  readonly #linkStats = new LinkStats();
  #connection: RTCPeerConnection | null = null;
  #qualityTimer: ReturnType<typeof setInterval> | null = null;
  #receivingPage = 0;
  #pageTimer: ReturnType<typeof setTimeout> | null = null;
  #heartbeat: ReturnType<typeof setInterval> | null = null;

  constructor(options: { withVideo: boolean }) {
    const start = takeCallStart(window);
    this.muted = start.startMuted;
    this.#withVideo = options.withVideo && start.withVideo;
  }

  async start(): Promise<void> {
    if (this.status === 'ended' || this.#starting || this.status === 'live') return;
    const startup = new AbortController();
    this.#starting = startup;
    try {
      this.status = 'starting';
      this.error = null;
      const state = await seshState.getValue();
      if (startup.signal.aborted) return;
      const applyVolumes = (saved: Awaited<ReturnType<typeof peopleVolumes.getValue>>) => {
        const levels = saved?.code === state.membership?.code ? (saved?.levels ?? {}) : {};
        this.peerVolumes = levels;
        for (const sink of this.#sinks.values())
          sink.element.volume = (levels[sink.memberId] ?? 100) / 100;
      };
      const savedVolumes = await peopleVolumes.getValue();
      if (startup.signal.aborted) return;
      applyVolumes(savedVolumes);
      this.#stopVolumes?.();
      this.#stopVolumes = peopleVolumes.watch(applyVolumes);
      if (!this.#adopt(state)) {
        this.#end();
        return;
      }

      // Observe membership before permission/network waits. A leave, removal or
      // room switch cancels the pending startup just as it ends a live call.
      this.#stopWatching?.();
      this.#stopWatching = seshState.watch((next) => {
        if (!this.#adopt(next)) this.#end();
      });
      window.addEventListener('pagehide', this.#sendLeaveBeacon);
      const current = await seshState.getValue();
      if (startup.signal.aborted) return;
      if (!this.#adopt(current)) {
        this.#end();
        return;
      }

      try {
        await requireServiceAccess();
      } catch (error) {
        if (!startup.signal.aborted) {
          this.error = toUserError(error, 'C06');
          this.status = 'unavailable';
        }
        return;
      }
      if (startup.signal.aborted) return;

      try {
        // Publish the track the browser actually grants. Reopening the device by
        // ID can fail even after permission succeeds, especially for Bluetooth.
        await this.#acquireMicrophone(startup.signal);
        if (startup.signal.aborted) return;
      } catch (error) {
        if (startup.signal.aborted) return;
        this.error = userError(
          error instanceof DOMException && error.name === 'NotAllowedError' ? 'C03' : 'C04',
        );
        this.status = 'needs-permission';
        return;
      }

      const identity = this.#identity!;
      const prefix = `${hostOrigin()}/parties/rooms/${identity.code}/call`;
      // Fetched here rather than by partytracks, which would leave out the
      // member's credentials. A server without a Realtime app says so here.
      const iceServers = await this.#fetchIceServers(prefix, startup.signal);
      if (!iceServers || startup.signal.aborted) {
        this.#releaseMicrophone();
        return;
      }
      this.#partyTracks = new PartyTracks({
        prefix,
        headers: this.#headers,
        iceServers,
      });
      this.#subscriptions.push(
        this.#partyTracks.sessionError$.subscribe(() => (this.error = userError('C08'))),
        this.#partyTracks.peerConnectionState$.subscribe((connection) => {
          if (connection === 'connected' && this.error?.code === 'C08') this.error = null;
        }),
        this.#partyTracks.peerConnection$.subscribe(
          (connection) => (this.#connection = connection),
        ),
      );
      this.#qualityTimer = setInterval(() => void this.#checkQuality(), QUALITY_SAMPLE_MS);
      // Repeat what this page sends, so the room can tell a page that closed
      // without saying goodbye, and puts this one back if it was cut off.
      this.#heartbeat = setInterval(() => {
        if (this.#identity && this.#sent)
          this.#stateWrites.set({ identity: this.#identity, value: this.#sent, keepalive: false });
      }, CALL_HEARTBEAT_MS);

      this.#subscriptions.push(
        this.#partyTracks
          .push(this.#micTracks, { sendEncodings$: of(MIC_ENCODINGS) })
          .subscribe((metadata) => {
            this.#audio = metadata;
            this.#publish();
          }),
        this.#camera.error$.subscribe(() => {
          this.error = userError('C04');
          this.setCamera(false);
        }),
      );
      if (this.#withVideo) this.setCamera(true);

      this.status = 'live';
      this.#syncPeers();
    } finally {
      if (this.#starting === startup) this.#starting = null;
    }
  }

  #releaseMicrophone(): void {
    this.#microphone?.stop();
    this.#microphone = null;
    if (this.#identity) this.speaking.unwatch(this.#identity.memberId);
  }

  async #acquireMicrophone(signal?: AbortSignal): Promise<void> {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    if (signal?.aborted || this.status === 'ended') {
      for (const track of stream.getTracks()) track.stop();
      return;
    }
    const track = stream.getAudioTracks()[0];
    if (!track) throw new Error('Microphone unavailable');
    this.#releaseMicrophone();
    // Disable the track before the publisher or the speaking meter can observe it.
    track.enabled = !this.muted;
    this.#microphone = track;
    track.addEventListener(
      'ended',
      () => {
        if (this.#microphone !== track || this.status === 'ended') return;
        this.muted = true;
        this.error = userError('C05');
        this.#publish();
      },
      { once: true },
    );
    this.#micTracks.next(track);
    if (this.#identity) this.speaking.watch(this.#identity.memberId, track);
  }

  async retryMicrophone(unmute = false): Promise<void> {
    if (this.status !== 'live' || this.#acquiringMic) return;
    this.#acquiringMic = true;
    try {
      await this.#acquireMicrophone();
      const track = this.#microphone;
      if (unmute && track?.readyState === 'live') {
        track.enabled = true;
        this.muted = false;
      }
      if (this.error?.code === 'C05') this.error = null;
      this.#publish();
    } catch {
      this.error = userError('C05');
    } finally {
      this.#acquiringMic = false;
    }
  }

  toggleMute(): void {
    const track = this.#microphone;
    if (!track || track.readyState === 'ended') {
      void this.retryMicrophone(true);
      return;
    }
    track.enabled = !track.enabled;
    this.muted = !track.enabled;
    this.#publish();
  }

  setCamera(on: boolean): void {
    if (!this.#partyTracks || on === this.cameraOn) return;
    if (on && this.#room?.callVideoPaused) {
      this.error = userError('C11');
      return;
    }
    this.cameraOn = on;
    const generation = ++this.#cameraGeneration;
    if (on) {
      this.#camera.enableSource();
      const track$ = this.#camera.broadcastTrack$;
      const push = combineLatest([
        track$,
        this.#partyTracks.push(track$, {
          sendEncodings$: of(CAMERA_ENCODINGS),
        }),
      ]).subscribe(([track, metadata]) => {
        if (generation !== this.#cameraGeneration || !this.cameraOn || this.status === 'ended')
          return;
        this.localVideo = track;
        this.#video = metadata;
        this.#publish();
      });
      this.#cameraPush = push;
    } else {
      // Unsubscribing closes the pushed track and turns the camera light off.
      this.#cameraPush?.unsubscribe();
      this.#cameraPush = null;
      this.#camera.disableSource();
      this.localVideo = null;
      this.#video = null;
      this.#publish();
    }
  }

  setPeerVolume(memberId: string, value: number): void {
    const percent = Math.round(Math.max(0, Math.min(100, Number.isFinite(value) ? value : 100)));
    this.peerVolumes = { ...this.peerVolumes, [memberId]: percent };
    if (this.#identity) void savePeopleVolume(this.#identity.code, memberId, percent);
    for (const sink of this.#sinks.values())
      if (sink.memberId === memberId) sink.element.volume = percent / 100;
  }

  async #playVoice(key: string): Promise<void> {
    const sink = this.#sinks.get(key);
    if (!sink) return;
    const stream = sink.element.srcObject;
    try {
      await sink.element.play();
      if (sink.element.srcObject === stream) sink.blocked = false;
    } catch (error) {
      if (
        sink.element.srcObject === stream &&
        !(error instanceof DOMException && error.name === 'AbortError')
      )
        sink.blocked = true;
    }
    this.audioBlocked = [...this.#sinks.values()].some((voice) => voice.blocked);
  }

  async resumeAudio(): Promise<void> {
    await Promise.all([...this.#sinks.keys()].map((key) => this.#playVoice(key)));
  }

  leave(): void {
    // keepalive: ending the call removes this page right away. Sent at once,
    // not behind a write still in flight: the page may be gone before that ends.
    if (this.#identity && (this.#sent || this.#wanted)) {
      // A write still waiting to be sent sees the call ended and skips itself.
      const identity = this.#identity;
      void this.#putState(identity, null, true).catch(() =>
        this.#stateWrites.set({ identity, value: null, keepalive: true }),
      );
    }
    this.#sent = null;
    this.#end();
  }

  async #fetchIceServers(prefix: string, signal: AbortSignal): Promise<RTCIceServer[] | null> {
    try {
      const response = await fetch(`${prefix}/generate-ice-servers`, {
        headers: this.#headers,
        redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(CALL_REQUEST_TIMEOUT)]),
      });
      const body: { iceServers?: RTCIceServer[]; errorCode?: string } = await response.json();
      if (response.ok && body.iceServers) return body.iceServers;
      this.error = toUserError(body.errorCode, 'C06');
    } catch (error) {
      this.error = toUserError(error, 'C06');
    }
    if (signal.aborted) return null;
    this.status = 'unavailable';
    return null;
  }

  /** Takes in the latest background state; false when this page has no sesh to join. */
  #adopt(state: SeshState): boolean {
    const membership = state.link === 'off' ? null : state.membership;
    if (!membership) return false;
    // A new member id means the old one expired and its call sessions with it.
    if (
      this.#identity &&
      (this.#identity.memberId !== membership.memberId || this.#identity.code !== membership.code)
    )
      return false;
    this.#identity = { code: membership.code, memberId: membership.memberId };
    this.#headers.set('Authorization', `Bearer ${membership.token}`);
    if (state.room?.code === membership.code) this.#room = state.room;
    if (this.status === 'live') this.#syncPeers();
    return true;
  }

  setVideoPage(page: number): void {
    if (this.status !== 'live' || !Number.isInteger(page)) return;
    const last = Math.floor(this.peers.length / CALL_PAGE_SIZE);
    const next = Math.max(0, Math.min(last, page));
    if (next === this.videoPage) return;
    this.videoPage = next;
    // Show the next set of avatars immediately. Coalesce quick taps before
    // renegotiating video with the SFU. Voice stays attached across pages.
    if (this.#pageTimer) clearTimeout(this.#pageTimer);
    this.#pageTimer = setTimeout(() => {
      this.#pageTimer = null;
      this.#receivingPage = this.videoPage;
      this.#syncPeers();
    }, 150);
  }

  #applyQuality(next: QualityState, peerCount: number): void {
    // A second page means more voices and up to four incoming cameras.
    // Start on the small layer and keep it as the ceiling for this group.
    // Ignoring a step up must not reset the cooldown for a real step down.
    this.#qualityState =
      peerCount >= CALL_PAGE_SIZE && next.quality === 'high'
        ? { ...this.#qualityState, quality: 'low' }
        : next;
    if (this.quality === this.#qualityState.quality) return;
    this.quality = this.#qualityState.quality;
    if (this.quality !== 'audio') this.#videoLayer$.next(VIDEO_LAYER[this.quality]);
  }

  /** Receive everyone's voice and only the cameras on the current page. */
  #syncPeers(): void {
    const identity = this.#identity;
    const partyTracks = this.#partyTracks;
    if (!identity || !partyTracks || !this.#room) return;

    // Video is at capacity: the room already stopped advertising everyone's camera.
    if (this.#room.callVideoPaused && this.cameraOn) {
      this.setCamera(false);
      this.error = userError('C11');
    } else if (!this.#room.callVideoPaused && this.error?.code === 'C11') {
      this.error = null;
    }

    const members = this.#room.members;
    const me = members.find((member) => member.id === identity.memberId);
    if (me && this.#wanted && !me.call) {
      // The room lost what we send (a reconnect as a fresh record): say it again.
      this.#sent = null;
      this.#publish();
    }
    const callers = members.flatMap((member) =>
      member.id !== identity.memberId && member.call ? [{ member, call: member.call }] : [],
    );
    const last = Math.floor(callers.length / CALL_PAGE_SIZE);
    this.videoPage = Math.min(this.videoPage, last);
    this.#receivingPage = Math.min(this.#receivingPage, last);
    this.#applyQuality(this.#qualityState, callers.length);

    // Drop old subscriptions before opening new ones so a page change never
    // needs two pages of video. Tile zero is the local viewer.
    const wanted = new Set<string>();
    const selected = callers.map(({ member, call }, index) => {
      const visible = Math.floor((index + 1) / CALL_PAGE_SIZE) === this.#receivingPage;
      const video = visible && this.quality !== 'audio' ? call.video : null;
      if (call.audio) wanted.add(trackKey(call.audio));
      if (video) wanted.add(trackKey(video));
      return { member, call, video };
    });
    for (const [key, pull] of this.#pulls) {
      if (wanted.has(key)) continue;
      pull.subscription.unsubscribe();
      this.#pulls.delete(key);
    }
    this.peers = selected.map(({ member, call, video }) => ({
      id: member.id,
      name: member.name,
      muted: call.muted,
      cameraOn: !!call.video,
      audio: call.audio ? this.#pull(partyTracks, member.id, 'audio', call.audio) : null,
      video: video ? this.#pull(partyTracks, member.id, 'video', video) : null,
    }));
    this.videoPaused = this.quality === 'audio' && callers.some(({ call }) => call.video);
  }

  #pull(
    partyTracks: PartyTracks,
    memberId: string,
    kind: 'audio' | 'video',
    track: CallTrack,
  ): MediaStreamTrack | null {
    const key = trackKey(track);
    const existing = this.#pulls.get(key);
    if (existing) return existing.track;

    const pulled$ = partyTracks.pull(
      of({ ...track, location: 'remote' }),
      kind === 'video'
        ? {
            simulcast: {
              preferredRid$: this.#videoLayer$.pipe(distinctUntilChanged()),
            },
          }
        : undefined,
    );
    const entry = { track: null as MediaStreamTrack | null, subscription: new Subscription() };
    this.#pulls.set(key, entry);
    if (kind === 'audio') {
      const element = new Audio();
      element.volume = (this.peerVolumes[memberId] ?? 100) / 100;
      this.#sinks.set(key, { memberId, element, blocked: false });
      entry.subscription.add(() => {
        element.pause();
        element.srcObject = null;
        this.#sinks.delete(key);
        this.audioBlocked = [...this.#sinks.values()].some((voice) => voice.blocked);
        if (![...this.#sinks.values()].some((voice) => voice.memberId === memberId))
          this.speaking.unwatch(memberId);
      });
    }
    let subscribing = true;
    entry.subscription.add(
      pulled$.subscribe((received) => {
        if (received === entry.track) return;
        entry.track = received;
        const sink = this.#sinks.get(key);
        if (sink) {
          // Follow the browser's selected output. Setting an explicit sink ID can
          // require a separate speaker permission in an embedded Chrome frame.
          sink.element.srcObject = new MediaStream([received]);
          void this.#playVoice(key);
          this.speaking.watch(memberId, received);
        }
        if (!subscribing) this.#syncPeers();
      }),
    );
    subscribing = false;
    return entry.track;
  }

  async #checkQuality(): Promise<void> {
    const connection = this.#connection;
    if (!connection || this.status !== 'live') return;
    const link = await this.#linkStats.read(connection).catch(() => null);
    if (!link || this.status !== 'live' || connection !== this.#connection) return;
    const me = this.#room?.members.find((member) => member.id === this.#identity?.memberId);
    const previous = this.quality;
    const next = stepQuality(
      this.#qualityState,
      { ...link, movieStalled: me?.wait === 'buffering' },
      Date.now(),
    );
    this.#applyQuality(next, this.peers.length);
    if (this.quality === previous) return;
    // Voice only stops pulling video entirely; leaving it pulls video again.
    if (this.quality === 'audio' || previous === 'audio') this.#syncPeers();
  }

  #publish(): void {
    const identity = this.#identity;
    if (!identity || this.status === 'ended' || !this.#audio) return;
    this.#wanted = {
      audio: toCallTrack(this.#audio),
      video: this.#video ? toCallTrack(this.#video) : null,
      muted: this.muted,
    };
    if (JSON.stringify(this.#wanted) === JSON.stringify(this.#sent)) return;
    const wanted = this.#wanted;
    this.#sent = wanted;
    this.#stateWrites.set({ identity, value: wanted, keepalive: false });
  }

  async #putState(identity: Identity, call: MemberCall | null, keepalive = false): Promise<void> {
    const response = await fetch(`${hostOrigin()}/parties/rooms/${identity.code}/call/state`, {
      method: 'PUT',
      redirect: 'error',
      headers: {
        ...Object.fromEntries(this.#headers),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(call),
      keepalive,
      signal: AbortSignal.timeout(CALL_REQUEST_TIMEOUT),
    });
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      if (
        body?.errorCode === 'C01' ||
        body?.errorCode === 'C02' ||
        body?.errorCode === 'C09' ||
        body?.errorCode === 'C12' ||
        body?.errorCode === 'J18' ||
        body?.errorCode === 'J19'
      )
        this.#end();
      // Video filled up between the room's last update and this camera turning on.
      if (body?.errorCode === 'C11') {
        this.setCamera(false);
        this.error = userError('C11');
      }
      throw new CallStateError(response.status === 429 || response.status >= 500, response.status);
    }
    if (this.error?.code === 'C08') this.error = null;
  }

  // Closing the tab or leaving Netflix takes this page with it; tell the room.
  #sendLeaveBeacon = (): void => this.leave();

  #end(): void {
    if (this.status === 'ended') return;
    this.status = 'ended';
    this.#starting?.abort();
    window.removeEventListener('pagehide', this.#sendLeaveBeacon);
    if (this.#qualityTimer) clearInterval(this.#qualityTimer);
    if (this.#heartbeat) clearInterval(this.#heartbeat);
    if (this.#pageTimer) clearTimeout(this.#pageTimer);
    this.#stopWatching?.();
    this.#stopVolumes?.();
    this.#cameraPush?.unsubscribe();
    for (const subscription of this.#subscriptions) subscription.unsubscribe();
    for (const pull of this.#pulls.values()) pull.subscription.unsubscribe();
    this.#pulls.clear();
    this.#releaseMicrophone();
    this.#micTracks.complete();
    this.#camera.disableSource();
    this.speaking.stop();
    this.#sinks.clear();
    this.peers = [];
    this.localVideo = null;
  }
}

function trackKey(track: CallTrack): string {
  return `${track.sessionId}/${track.trackName}`;
}

function toCallTrack(metadata: TrackMetadata): CallTrack {
  return { sessionId: metadata.sessionId!, trackName: metadata.trackName! };
}

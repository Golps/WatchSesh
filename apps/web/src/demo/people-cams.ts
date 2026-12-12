// Local prerecorded takes, captured into the real extension call UI.
import mayaUrl from './media/maya-loop.mp4';
import alexUrl from './media/alex-loop.mp4';
import emmaUrl from './media/emma-loop.mp4';
import raviUrl from './media/ravi-loop.mp4';
import { avatars } from './people-portraits';
import { reactions, type Cam } from './cams';

const ids = ['pip', 'bun', 'mo', 'dot'] as const;
type Id = (typeof ids)[number];
const clips = [mayaUrl, alexUrl, emmaUrl, raviUrl];

async function source(url: string, loop: boolean): Promise<HTMLVideoElement> {
  const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error('Camera clip unavailable');
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.loop = loop;
  video.src = URL.createObjectURL(await response.blob());
  await new Promise<void>((resolve, reject) => {
    const done = () => {
      clean();
      resolve();
    };
    const error = () => {
      clean();
      URL.revokeObjectURL(video.src);
      reject(new Error('Camera clip did not decode'));
    };
    const timeout = setTimeout(error, 10_000);
    const clean = () => {
      clearTimeout(timeout);
      video.removeEventListener('loadedmetadata', done);
      video.removeEventListener('error', error);
    };
    // Metadata, not a first frame: iOS Safari loads no frames for a video that
    // isn't playing yet. Frames are drawn once they exist (see draw below).
    video.addEventListener('loadedmetadata', done, { once: true });
    video.addEventListener('error', error, { once: true });
    video.load();
  });
  return video;
}

/** `needsTap`: the browser refused to start the camera loops without a tap. */
export async function createCams(names: readonly Id[], _dark: boolean, needsTap: () => void) {
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  if (calm.matches || !HTMLCanvasElement.prototype.captureStream)
    throw new Error('Use the still camera preview');
  const loaded = await Promise.allSettled(
    names.map((name) => source(clips[ids.indexOf(name)]!, true)),
  );
  const videos = loaded.flatMap((item) => (item.status === 'fulfilled' ? [item.value] : []));
  const tracks: MediaStreamTrack[] = [];
  let requested = false;
  let active = false;
  let suspended = false;
  let disposed = false;

  function setup(name: Id, index: number) {
    const canvas = document.createElement('canvas');
    canvas.width = 480;
    canvas.height = 270;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Camera canvas unavailable');
    const video = videos[index]!;
    const take = reactions(name, video);
    const resume = () => {
      if (active && video.paused && !take.resting) play(video);
    };
    const track = canvas.captureStream(24).getVideoTracks()[0];
    if (!track) throw new Error('Camera track unavailable');
    tracks.push(track);
    return {
      cam: {
        name,
        avatar: avatars[name],
        track,
        reset() {
          take.reset();
          resume();
        },
        react(gesture) {
          if (!active) return;
          take.react(gesture);
          resume();
        },
      } satisfies Cam,
      resume,
      draw(dt: number) {
        const opacity = take.frame(dt, resume);
        if (opacity) {
          context.globalAlpha = opacity;
          context.drawImage(video, 0, 0, 480, 270);
        }
      },
    };
  }

  function play(video: HTMLVideoElement): void {
    void video
      .play()
      .then(() => {
        if (!active) video.pause();
      })
      .catch((error: unknown) => {
        if (!active || !(error instanceof DOMException)) return;
        // Autoplay refused (iOS Low Power Mode): a tap starts them again.
        if (error.name === 'NotAllowedError') needsTap();
      });
  }

  function sync(): void {
    const next = requested && !disposed && !suspended && !document.hidden && !calm.matches;
    if (next === active) return;
    active = next;
    if (active) for (const state of states) state.resume();
    else for (const video of videos) video.pause();
  }

  function hide(event: PageTransitionEvent): void {
    if (!event.persisted) return dispose();
    suspended = true;
    sync();
  }
  function show(): void {
    suspended = false;
    sync();
  }
  function dispose(): void {
    if (disposed) return;
    disposed = true;
    active = false;
    window.removeEventListener('pageshow', show);
    window.removeEventListener('pagehide', hide);
    document.removeEventListener('visibilitychange', sync);
    calm.removeEventListener('change', sync);
    for (const track of tracks) track.stop();
    for (const video of videos) {
      video.pause();
      URL.revokeObjectURL(video.src);
      video.removeAttribute('src');
      video.load();
    }
  }

  let states: ReturnType<typeof setup>[];
  try {
    if (videos.length !== names.length) throw new Error('Camera clips unavailable');
    states = names.map(setup);
  } catch (error) {
    dispose();
    throw error;
  }

  const cams = Object.fromEntries(states.map(({ cam }) => [cam.name, cam])) as Record<Id, Cam>;
  window.addEventListener('pageshow', show);
  window.addEventListener('pagehide', hide);
  document.addEventListener('visibilitychange', sync);
  calm.addEventListener('change', sync);

  return {
    cams,
    dispose,
    tapToPlay() {
      if (!active) return;
      for (const state of states) state.resume();
    },
    setActive(next: boolean) {
      requested = next;
      sync();
    },
    theme(_nextDark: boolean) {},
    frame(dt: number) {
      if (!active) return;
      for (const state of states) state.draw(dt);
    },
  };
}

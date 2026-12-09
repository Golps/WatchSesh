// Independent generated camera loops, captured into the real extension call UI.
import mayaUrl from './media/maya-loop.mp4';
import alexUrl from './media/alex-loop.mp4';
import emmaUrl from './media/emma-loop.mp4';
import raviUrl from './media/ravi-loop.mp4';
import { avatars } from './people-portraits';
import type { Cam } from './cams';

const ids = ['pip', 'bun', 'mo', 'dot'] as const;
type Id = (typeof ids)[number];
const clips = [mayaUrl, alexUrl, emmaUrl, raviUrl];
const phases = [0, 1.35, 2.7, 3.9];
const rates = [0.98, 1.02, 0.96, 1];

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
  const loaded = await Promise.allSettled(clips.map((url) => source(url, true)));
  if (loaded.some((item) => item.status === 'rejected')) {
    for (const item of loaded) if (item.status === 'fulfilled') URL.revokeObjectURL(item.value.src);
    throw new Error('Camera clips unavailable');
  }
  const videos = loaded.map((item) => (item as PromiseFulfilledResult<HTMLVideoElement>).value);
  let visible = false;
  let active = false;
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const states = names.map((name) => {
    const canvas = document.createElement('canvas');
    canvas.width = 480;
    canvas.height = 270;
    const context = canvas.getContext('2d')!;
    const column = ids.indexOf(name);
    const video = videos[column]!;
    video.currentTime = phases[column]!;
    video.playbackRate = rates[column]!;
    const draw = () => {
      if (video.readyState >= 2 && !video.seeking) context.drawImage(video, 0, 0, 480, 270);
    };
    video.addEventListener('seeked', draw, { once: true });
    draw();
    return { name, canvas, draw, video, avatar: avatars[name] };
  });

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
    active = visible && !document.hidden && !calm.matches;
    if (active) {
      for (const state of states) play(state.video);
    } else {
      for (const state of states) state.video.pause();
    }
  }
  const observer = new IntersectionObserver(([entry]) => {
    visible = !!entry?.isIntersecting;
    sync();
  });
  const stage = document.querySelector('.demo');
  if (stage) observer.observe(stage);
  document.addEventListener('visibilitychange', sync);
  calm.addEventListener('change', sync);

  const cams = Object.fromEntries(
    states.map((state) => [
      state.name,
      {
        name: state.name,
        avatar: state.avatar,
        track: state.canvas.captureStream(24).getVideoTracks()[0]!,
        talk(_seconds: number) {},
        feel(_expression: string, _seconds: number) {},
        laugh(_seconds: number) {},
        hop() {},
        wave(_seconds: number) {},
        lookUp(_seconds: number) {},
      } satisfies Cam,
    ]),
  ) as Record<Id, Cam>;

  window.addEventListener('pageshow', sync);
  window.addEventListener('pagehide', (event) => {
    if (event.persisted) {
      active = false;
      for (const video of videos) video.pause();
      return;
    }
    observer.disconnect();
    document.removeEventListener('visibilitychange', sync);
    calm.removeEventListener('change', sync);
    window.removeEventListener('pageshow', sync);
    for (const cam of Object.values(cams)) cam.track?.stop();
    for (const video of videos) {
      video.pause();
      URL.revokeObjectURL(video.src);
    }
  });

  return {
    cams,
    /** From a tap, which lets the browser start what it refused. */
    tapToPlay: sync,
    theme(_nextDark: boolean) {},
    frame(_dt: number) {
      for (const state of states) state.draw();
    },
  };
}

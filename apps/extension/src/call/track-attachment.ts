/** Reusing an attachment keeps an unchanged camera mounted across call-state updates. */
export function trackAttachments() {
  const attachments = new WeakMap<MediaStreamTrack, (element: HTMLVideoElement) => () => void>();
  return (track: MediaStreamTrack) => {
    let attach = attachments.get(track);
    if (!attach) {
      attach = (element: HTMLVideoElement) => {
        const stream = new MediaStream([track]);
        element.srcObject = stream;
        void element.play().catch(() => undefined);
        return () => {
          if (element.srcObject === stream) element.srcObject = null;
        };
      };
      attachments.set(track, attach);
    }
    return attach;
  };
}

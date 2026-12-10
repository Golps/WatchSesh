// A fixture player owns its controls' idle policy and native video shortcuts.
window.createPlayerFixture = (player, bar, hiddenClass, rerender) => {
  let idle = 0;
  let keepOnHover = false;
  let timer;
  let keys = 0;
  const controls = (visible) => {
    clearTimeout(timer);
    player.classList.toggle(hiddenClass, !visible);
  };
  const wake = () => {
    controls(true);
    if (!idle) return;
    timer = setTimeout(() => {
      if (bar()?.matches(':focus-within') || (keepOnHover && bar()?.matches(':hover'))) wake();
      else controls(false);
    }, idle);
  };
  player.addEventListener('mousemove', wake);
  player.addEventListener('focusin', wake);
  player.addEventListener('focusout', wake);
  document.addEventListener('keydown', () => keys++, true);
  document.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || !['Space', 'Enter', 'KeyK'].includes(event.code)) return;
    event.preventDefault();
    const video = player.querySelector('video');
    if (video.paused) void video.play();
    else video.pause();
  });
  return {
    keys: () => keys,
    controls,
    restAfter(ms, hover = false) {
      idle = ms;
      keepOnHover = hover;
      wake();
    },
    rerender,
  };
};

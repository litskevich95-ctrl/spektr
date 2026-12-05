'use strict';

window.mountSpectrumScene = function mountSpectrumScene(scene) {
  const object = scene.querySelector('.spectrum-object');
  const video = scene.querySelector('.spectrum-video');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const listeners = new AbortController();
  const { signal } = listeners;
  let visible = false;
  let frame = 0;
  let progress = 0;

  function seekToScroll() {
    if (video.readyState < 1 || video.seeking || !Number.isFinite(video.duration)) return;
    const target = video.duration * (.04 + .86 * progress);
    if (Math.abs(video.currentTime - target) > 1 / 48) video.currentTime = target;
  }

  function update() {
    frame = 0;
    if (!visible) return;
    const { top, height } = scene.getBoundingClientRect();
    const scrollY = Math.max(0, window.scrollY);
    const travel = Math.max(1, top + scrollY + height * .8);
    progress = motion.matches ? 0 : Math.min(1, scrollY / travel);
    object.style.setProperty('--spectrum-shift', (-32 * progress).toFixed(2) + 'px');
    object.style.setProperty('--spectrum-turn', (7 * progress).toFixed(2) + 'deg');
    seekToScroll();
  }

  function schedule() {
    if (visible && !frame) frame = requestAnimationFrame(update);
  }

  const intersection = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    scene.classList.toggle('spectrum-visible', visible);
    if (visible && !video.hasAttribute('src')) video.src = video.dataset.src;
    schedule();
  });
  intersection.observe(scene);
  const resize = new ResizeObserver(schedule);
  resize.observe(scene);
  window.addEventListener('scroll', schedule, { passive:true, signal });
  motion.addEventListener('change', schedule, { signal });
  video.addEventListener('loadedmetadata', schedule, { signal });
  video.addEventListener('seeked', () => {
    seekToScroll();
    if (!video.seeking && video.readyState >= 2) scene.classList.add('spectrum-media-ready');
  }, { signal });
  video.addEventListener('error', () => scene.classList.remove('spectrum-media-ready'), { signal });

  return () => {
    listeners.abort();
    intersection.disconnect();
    resize.disconnect();
    cancelAnimationFrame(frame);
    video.removeAttribute('src');
    video.load();
  };
};

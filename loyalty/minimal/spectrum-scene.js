'use strict';

function createPackedFrameLoader(signal) {
  const framesPerPack = 8;
  const packsAhead = 5;
  const lastPack = Math.floor((299 - 1) / framesPerPack);
  const tableBytes = (framesPerPack + 1) * 4;
  const packs = new Map();
  let startup;

  async function fetchPack(index) {
    let error;
    for (const delay of [0, 180, 400]) {
      if (delay) await new Promise(resolve => setTimeout(resolve, delay));
      signal.throwIfAborted();
      try {
        const response = await fetch('./assets/crystal-motion/' + index + '.bin', { signal });
        if (!response.ok) throw new Error('Crystal frames returned HTTP ' + response.status);
        const bytes = await response.arrayBuffer();
        if (bytes.byteLength <= tableBytes) throw new Error('Incomplete crystal frame package');
        return bytes;
      } catch (failure) {
        error = failure;
      }
    }
    throw error;
  }

  function getPack(index) {
    if (!packs.has(index)) {
      const pending = fetchPack(index).catch(error => {
        packs.delete(index);
        throw error;
      });
      packs.set(index, pending);
    }
    return packs.get(index);
  }

  function prepareOpeningFrames() {
    if (!startup) {
      startup = Promise.all(Array.from({ length: packsAhead + 1 }, (_, index) => getPack(index)))
        .catch(error => {
          startup = undefined;
          throw error;
        });
    }
    return startup;
  }

  return async function readFrame(image, index) {
    const position = index - 1;
    const pack = Math.floor(position / framesPerPack);
    const slot = position % framesPerPack;
    await prepareOpeningFrames();
    const current = getPack(pack);
    if (slot === 0) {
      for (let ahead = pack + 1; ahead <= Math.min(lastPack, pack + packsAhead); ahead++) {
        getPack(ahead).catch(() => {});
      }
    }
    const bytes = await current;
    signal.throwIfAborted();
    const table = new DataView(bytes);
    const start = table.getUint32(slot * 4, true);
    const end = table.getUint32((slot + 1) * 4, true);
    if (start < tableBytes || end > bytes.byteLength || end <= start) {
      throw new Error('Invalid crystal frame offsets');
    }
    image.dataset.frame = String(index);
    const url = URL.createObjectURL(new Blob([new Uint8Array(bytes, start, end - start)], { type: 'image/webp' }));
    try {
      image.src = url;
      await image.decode();
    } finally {
      URL.revokeObjectURL(url);
    }
  };
}


window.mountSpectrumScene = function mountSpectrumScene(scene) {
  const viewport = scene.querySelector('.spectrum-frames');
  const lastFrame = 299;
  const frameInterval = 1000 / 30;
  const pixelsPerFrame = 9;
  const queueLimit = 5;
  const bufferRadius = 7;
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const listeners = new AbortController();
  const { signal } = listeners;
  const readPackedFrame = createPackedFrameLoader(signal);
  const buffer = new Map();

  let visible = false;
  let animationId = 0;
  let frameIndex = 0;
  let targetFrame = 0;
  let lastScrollY = Math.max(0, window.scrollY);
  let nextFrameAt = 0;
  let lastScrollAt = 0;

  function loadFrame(index) {
    if (buffer.has(index)) return buffer.get(index);
    const image = new Image();
    image.alt = '';
    const frame = { image, ready: false };
    buffer.set(index, frame);
    readPackedFrame(image, index).then(() => {
      if (buffer.get(index) !== frame) return;
      frame.ready = true;
      schedule();
    }).catch(() => {
      if (buffer.get(index) === frame) buffer.delete(index);
    });
    return frame;
  }

  function prefetch() {
    for (const index of buffer.keys()) {
      if (Math.abs(index - frameIndex) > bufferRadius) buffer.delete(index);
    }
    for (let offset = 1; offset <= bufferRadius; offset++) {
      if (frameIndex + offset <= lastFrame) loadFrame(frameIndex + offset);
      if (frameIndex - offset > 0) loadFrame(frameIndex - offset);
    }
  }

  function showFrame(index) {
    if (index === 0) {
      scene.classList.remove('spectrum-media-ready');
      viewport.replaceChildren();
      return true;
    }
    const frame = loadFrame(index);
    if (!frame.ready) return false;
    viewport.replaceChildren(frame.image);
    scene.classList.add('spectrum-media-ready');
    return true;
  }

  function update(time) {
    animationId = 0;
    if (!visible || motion.matches) return;
    if (time - lastScrollAt > 210) {
      targetFrame = frameIndex;
      nextFrameAt = 0;
      return;
    }
    const step = Math.sign(Math.round(targetFrame) - frameIndex);
    if (!step) {
      nextFrameAt = 0;
      return;
    }
    if (time + 1 >= nextFrameAt) {
      const next = frameIndex + step;
      if (!showFrame(next)) return;
      frameIndex = next;
      prefetch();
      nextFrameAt = Math.max(nextFrameAt + frameInterval, time + .8 * frameInterval);
    }
    schedule();
  }

  function schedule() {
    if (visible && !motion.matches && !animationId) animationId = requestAnimationFrame(update);
  }

  function onScroll() {
    const scrollY = Math.max(0, window.scrollY);
    const delta = scrollY - lastScrollY;
    lastScrollY = scrollY;
    if (!visible || motion.matches || delta === 0) return;
    lastScrollAt = performance.now();

    // Drop queued movement in the old direction. A wheel notch can queue only
    // a few frames, so the object settles quickly after scrolling stops.
    if (delta * (Math.round(targetFrame) - frameIndex) < 0) targetFrame = frameIndex;
    const low = Math.max(0, frameIndex - queueLimit);
    const high = Math.min(lastFrame, frameIndex + queueLimit);
    targetFrame = Math.max(low, Math.min(high, targetFrame + delta / pixelsPerFrame));
    if (scrollY === 0 && frameIndex <= queueLimit) targetFrame = 0;
    schedule();
  }

  function updateMotionPreference() {
    if (motion.matches) {
      targetFrame = frameIndex = 0;
      nextFrameAt = 0;
      buffer.clear();
      showFrame(0);
    } else if (visible) {
      prefetch();
    }
  }

  const intersection = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    if (visible && !motion.matches) {
      prefetch();
    } else {
      targetFrame = frameIndex;
      nextFrameAt = 0;
    }
  });
  intersection.observe(scene);
  window.addEventListener('scroll', onScroll, { passive: true, signal });
  motion.addEventListener('change', updateMotionPreference, { signal });

  return () => {
    listeners.abort();
    intersection.disconnect();
    cancelAnimationFrame(animationId);
    buffer.clear();
  };
};

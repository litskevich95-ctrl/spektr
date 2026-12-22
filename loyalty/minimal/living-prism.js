'use strict';

(() => {
  const width = 1200;
  const height = 800;
  const source = [530, 432];
  const apex = [862, 104];
  const left = [576, 565];
  const front = [885, 663];
  const right = [1146, 567];
  const neutral = '236, 239, 247';
  const channels = [
    { rgb: '255, 156, 72', entry: [658, 433], exit: [1064, 435], end: [1200, 478], facet: [apex, left, front], reflection: [810, 488] },
    { rgb: '163, 109, 255', entry: [645, 455], exit: [1083, 465], end: [1200, 545], facet: [apex, front, right], reflection: [945, 490] },
    { rgb: '60, 211, 255', entry: [631, 477], exit: [1112, 511], end: [1200, 636], facet: [left, [850, 469], right, front], reflection: [895, 598] },
  ];
  const alpha = (rgb, opacity) => 'rgba(' + rgb + ', ' + opacity + ')';
  const clamp = value => Math.max(0, Math.min(1, value));
  const interpolate = ([x1, y1], [x2, y2], ratio) => [x1 + (x2 - x1) * ratio, y1 + (y2 - y1) * ratio];

  function polygon(context, points) {
    context.beginPath();
    context.moveTo(...points[0]);
    for (const point of points.slice(1)) context.lineTo(...point);
    context.closePath();
  }

  function softLight(context, center, radius, rgb, intensity) {
    const glow = context.createRadialGradient(...center, 0, ...center, radius);
    glow.addColorStop(0, alpha(rgb, intensity));
    glow.addColorStop(.24, alpha(rgb, intensity * .5));
    glow.addColorStop(.65, alpha(rgb, intensity * .1));
    glow.addColorStop(1, alpha(rgb, 0));
    context.fillStyle = glow;
    context.fillRect(center[0] - radius, center[1] - radius, radius * 2, radius * 2);
  }

  function ray(context, from, to, startWidth, endWidth, rgb, intensity, fade = false) {
    const dx = to[0] - from[0];
    const dy = to[1] - from[1];
    const length = Math.hypot(dx, dy);
    if (length < 1) return;
    context.save();
    context.translate(...from);
    context.rotate(Math.atan2(dy, dx));
    for (const [spread, opacity] of [[6, .055], [2.4, .11], [1, .58], [.24, .8]]) {
      const gradient = context.createLinearGradient(0, 0, length, 0);
      gradient.addColorStop(0, alpha(rgb, intensity * opacity * .92));
      gradient.addColorStop(.72, alpha(rgb, intensity * opacity));
      gradient.addColorStop(1, alpha(rgb, fade ? 0 : intensity * opacity * .54));
      polygon(context, [[0, -startWidth * spread], [length, -endWidth * spread],
        [length, endWidth * spread], [0, startWidth * spread]]);
      context.fillStyle = gradient;
      context.fill();
    }
    context.restore();
  }

  function drawSource(context, intensity) {
    for (const [angle, length, thickness] of [
      [0, 103, 1.4], [Math.PI / 2, 68, 1.1], [.49, 39, .7], [-.67, 48, .8], [.92, 31, .7],
    ]) {
      const offset = [Math.cos(angle) * length, Math.sin(angle) * length];
      ray(context, source, [source[0] + offset[0], source[1] + offset[1]], thickness, .04, neutral, intensity, true);
      ray(context, source, [source[0] - offset[0], source[1] - offset[1]], thickness, .04, neutral, intensity, true);
    }
    softLight(context, source, 35, neutral, intensity * .44);
    softLight(context, source, 8, neutral, intensity);
  }

  function drawChannel(context, channel, progress) {
    if (progress === 0) return;
    const light = Math.pow(progress, .64);
    const { rgb, entry, exit, end, facet, reflection } = channel;
    // Let the first glints reach the glass before colors spread across the facets.
    const reached = interpolate(entry, exit, .23 + progress * .77);
    ray(context, source, entry, .55, 1.45, rgb, light * .69);
    context.save();
    polygon(context, [apex, left, front, right]);
    context.clip();
    ray(context, entry, reached, 1.8, 3.2, rgb, light, true);
    context.save();
    polygon(context, facet);
    context.clip();
    softLight(context, interpolate(entry, reflection, .28 + progress * .72), 36 + 195 * progress, rgb, light * .73);
    context.restore();
    softLight(context, reached, 10 + progress * 18, rgb, light * .55);
    context.restore();
    ray(context, exit, interpolate(exit, end, progress), 1.8, 5 + progress * 5, rgb, light * .8, true);
    softLight(context, interpolate(front, right, .4), 35 + 60 * progress, rgb, light * .1);
  }

  window.mountLivingPrism = scene => {
    const canvas = scene.querySelector('canvas');
    const context = canvas.getContext('2d');
    if (!context) return null;
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let liveLevels = scene.dataset.lightLevels.split(',').map(Number);
    let displayed = liveLevels.slice();
    let animation;
    let size;
    let previousTime;

    function render() {
      if (!size) return;
      context.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
      context.clearRect(0, 0, width, height);
      context.globalCompositeOperation = 'lighter';
      for (const [index, channel] of channels.entries()) drawChannel(context, channel, displayed[index]);
      drawSource(context, .57 + .43 * Math.max(...displayed));
    }

    function resize() {
      const bounds = canvas.getBoundingClientRect();
      const ratio = Math.min(window.devicePixelRatio || 1, 1.5);
      size = bounds.width > 0;
      canvas.width = Math.round(bounds.width * ratio);
      canvas.height = Math.round(bounds.height * ratio);
      render();
    }

    function tick(time) {
      const factor = motion.matches ? 1 : 1 - Math.exp(-Math.min(time - (previousTime ?? time - 16), 48) / 170);
      previousTime = time;
      displayed = displayed.map((value, i) => {
        const target = liveLevels[i];
        return Math.abs(target - value) < .001 ? target : value + (target - value) * factor;
      });
      render();
      if (displayed.some((value, i) => value !== liveLevels[i])) animation = requestAnimationFrame(tick);
      else {
        animation = undefined;
        previousTime = undefined;
      }
    }

    function schedule() {
      if (animation === undefined) animation = requestAnimationFrame(tick);
    }

    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    resize();
    return {
      setLevels(levels) {
        if (levels === scene.dataset.lightLevels) return;
        scene.dataset.lightLevels = levels;
        liveLevels = levels.split(',').map(Number).map(clamp);
        schedule();
      },
      dispose() { observer.disconnect(); cancelAnimationFrame(animation); },
    };
  };
})();

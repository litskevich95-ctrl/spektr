'use strict';

window.spektrMinimalPreview = (() => {
  const covers = {
    ink: 'workshop.webp',
    sun: 'games.webp',
    lilac: 'dance.webp',
  };


  function image(entry) {
    const cover = Object.hasOwn(covers, entry.art) && covers[entry.art];
    return entry.image || (cover ? window.spektrEmbeddedAssets?.[cover] || './assets/' + cover : '');
  }

  function art(entry, escapeHtml) {
    const source = image(entry);
    return source ? `<div class="art"><img src="${escapeHtml(source)}" alt="" width="880" height="660" loading="lazy"></div>` : '';
  }

  function section(title, label, route, content) {
    return `<section class="shell section home-section" data-section="${route}">
      <div class="section-head"><h2>${title}</h2><a class="section-link" href="#${route}">${label}<span aria-hidden="true">↗</span></a></div>
      ${content}
    </section>`;
  }

  return { art, image, section };
})();

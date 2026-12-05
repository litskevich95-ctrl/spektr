'use strict';

window.spektrMinimalPreview = (() => {
  const storageKey = 'spektr-loyalty-minimal-role';
  const demoRoles = {
    member: { page:'profile', description:'Афиша, задания, баланс и награды' },
    specialist: { page:'moderation', description:'События на согласование и начисление баллов' },
    moderator: { page:'moderation', description:'Публикация событий, задания и награды' },
    owner: { page:'owner', description:'Роли, заявки и управление программой' },
  };
  const covers = {
    ink: 'workshop.webp',
    sun: 'games.webp',
    lilac: 'dance.webp',
  };
  let role = 'guest';
  let releaseScene;
  try {
    const saved = sessionStorage.getItem(storageKey);
    if (Object.hasOwn(spektrDemoStates, saved)) role = saved;
  } catch {}

  function selectRole(next) {
    role = next;
    try { sessionStorage.setItem(storageKey, next); } catch {}
  }

  function sampleDates(state) {
    state.events.sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
    for (const [index, event] of state.events.entries()) {
      const day = new Date(Date.now() + (3 + 4 * index) * 86400000 + 7 * 3600000);
      event.date = day.toISOString().slice(0, 10);
    }
    return state;
  }

  async function request(path, body) {
    const view = spektrDemoStates[role];
    switch (path) {
      case 'state':
        return sampleDates(structuredClone(view));
      case 'revision':
        return { revision:view.revision, user:view.me?.id || null };
      case 'demo':
        if (!Object.hasOwn(demoRoles, body?.role)) throw new Error('Выбери одну из демо-ролей.');
        selectRole(body.role);
        return { ok:true };
      case 'logout':
        selectRole('guest');
        return { ok:true };
      case 'action':
        if (!view.me) throw new Error('Выбери демо-роль.');
        if (body.action === 'settings') {
          view.me.settings = { alerts:body.alerts, email:false, theme:body.theme === 'dark' ? 'dark' : 'light' };
          return { ok:true };
        }
        if (body.action === 'alertsRead') {
          for (const item of view.alerts) item.read = true;
          return { ok:true };
        }
        throw new Error('Сохранение доступно в серверной версии.');
      default:
        throw new Error('Этот раздел доступен в серверной версии.');
    }
  }

  function image(entry) {
    const cover = Object.hasOwn(covers, entry.art) && covers[entry.art];
    return entry.image || (cover ? './assets/' + cover : '');
  }

  function art(entry, escapeHtml) {
    const source = image(entry);
    return source ? `<div class="art"><img src="${escapeHtml(source)}" alt="" width="880" height="660" loading="lazy"></div>` : '';
  }

  function accountActions(me, actions) {
    const switcher = `<button class="button role-switch" type="button" data-open="login">
      ${me ? 'Сменить роль' : 'Демо-кабинеты'}<span aria-hidden="true">↗</span>
    </button>`;
    return me ? actions + switcher : switcher;
  }

  function roleChooser(currentRole, roleNames) {
    return `<p class="muted role-intro">Выбери, чей кабинет посмотреть. Внутри тестовые данные.</p>
      <div class="role-list">${Object.entries(demoRoles).map(([key, { description }]) => `
        <button class="role-option" type="button" data-open="demo" data-id="${key}" aria-pressed="${key === currentRole}">
          <span><strong>${roleNames[key]}</strong><small>${description}</small></span>
          <span class="role-arrow" aria-hidden="true">↗</span>
        </button>`).join('')}</div>`;
  }

  function section(title, label, route, content) {
    return `<section class="shell section">
      <div class="section-head"><h2>${title}</h2><a class="section-link" href="#${route}">${label}<span aria-hidden="true">↗</span></a></div>
      ${content}
    </section>`;
  }

  function home({ events, tasks, news, profile }) {
    return `<section class="shell hero" aria-labelledby="hero-title">
      <div class="hero-copy">
        <p class="eyebrow">Программа лояльности</p>
        <h1 id="hero-title">От искры<br>до спектра</h1>
        <p class="lead">Ходи на события и выполняй задания в «Спектре». Получай Спектр-коины и обменивай их на награды.</p>
        <div class="actions">
          <a class="button ink hero-action" href="#events">Смотреть афишу <span aria-hidden="true">↗</span></a>
          ${profile}
        </div>
      </div>
      <div class="hero-visual spectrum-scene" aria-hidden="true">
        <div class="spectrum-rays"></div>
        <div class="spectrum-object">
          <div class="spectrum-fallback"><span></span><span></span><span></span></div>
          <video class="spectrum-video" muted playsinline preload="metadata" disablepictureinpicture
            data-src="https://v1.pinimg.com/videos/iht/expMp4/v2/ba/f7/be/baf7bec9868ccd2c75120aa2c2d9f920_720w.mp4"></video>
        </div>
      </div>
    </section>
    ${section('Ближайшие события', 'Вся афиша', 'events', events)}
    ${tasks ? section('Задания', 'Все задания', 'tasks', tasks) : ''}
    ${news ? section('Новости', 'Все новости', 'news', news) : ''}`;
  }

  function mount(main) {
    releaseScene?.();
    const scene = main.querySelector('.spectrum-scene');
    releaseScene = scene ? window.mountSpectrumScene(scene) : undefined;
  }

  const rolePage = key => demoRoles[key].page;
  return { request, art, image, accountActions, roleChooser, rolePage, home, mount };
})();

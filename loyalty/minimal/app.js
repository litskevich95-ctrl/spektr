'use strict';

const main = document.querySelector('main');
const preview = window.spektrMinimalPreview;
const staticDemo = window.spektrStaticDemo;
const dialog = document.querySelector('dialog');
const dialogContent = document.querySelector('#dialog-content');
const connection = document.querySelector('#connection');
const defaultState = { revision: -1, me: null, events: [], news: [], tasks: [], gifts: [] };
let data = defaultState;
let loading = true;
let requestSequence = 0;
let toastTimer;
let submitHandler;
let renderedMain;
let livingPrism;
let demoPrismLevel = null;
let pendingRetry;
let installPrompt;
let difficultyFilter = '';
let marketFilter = '';
let calendarMode = 'list';
let month = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 7);
let selectedDay = '';
let selectedChat = '';


const roleNames = { member: 'Участник', specialist: 'Специалист', moderator: 'Модератор', owner: 'Владелец' };
const levels = { easy: 'Простое', medium: 'Среднее', hard: 'Сложное' };
const categories = { merch: 'Фирменный мерч', perk: 'Возможности', partner: 'Подарки партнёров' };
const difficultyTones = { easy:'green', medium:'sun', hard:'pink' };
const categoryTones = { merch:'lilac', perk:'pink', partner:'green' };
const responseTones = { yes:'green', maybe:'sun', cannot:'lilac', 'not-interested':'neutral' };
const statusTones = { pending:'sun', reserved:'sun', approved:'green', confirmed:'green', done:'green',
  collected:'green', rejected:'red', expired:'neutral', cancelled:'neutral' };
const responses = { yes: 'Обязательно буду', maybe: 'Планирую прийти', cannot: 'Очень хочу, но не смогу', 'not-interested': 'Тема мне не актуальна' };
const statuses = { pending: 'На рассмотрении', approved: 'Одобрено', rejected: 'Отклонено', reserved: 'Забронировано',
  confirmed: 'Подтверждено', done: 'Выполнено', expired: 'Бронь истекла', collected: 'Выдано', cancelled: 'Отменено' };
const navItems = { home: 'Живой Спектр', events: 'Афиша и бронь', partners: 'Наши партнёры', tasks: 'Задания', market: 'Маркет', news: 'Новости',
  chats: 'Сообщения', profile: 'Профиль', moderation: 'Модерация', owner: 'Управление', privacy:'Персональные данные' };
const editable = () => ['owner', 'moderator'].includes(data.me?.role);
const isStaff = () => !!data.me && data.me.role !== 'member';
const byId = (entries, id) => (entries || []).find(entry => entry.id === id);
const person = id => byId(data.people, id)?.name || 'Пользователь';
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[char]);
const fmt = new Intl.NumberFormat('ru');
const prettyDate = value => new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(value));
const timeStamp = value => new Intl.DateTimeFormat('ru', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Novosibirsk' }).format(new Date(value));
const icon = name => {
  const paths = {
    bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/>',
    user: '<circle cx="12" cy="7" r="4"/><path d="M4 21v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18"/>',
  };
  return `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round">${paths[name]}</svg>`;
};
const button = (label, open, id = '', look = 'outline') => `<button class="button ${look}" type="button" data-open="${esc(open)}" data-id="${esc(id)}">${esc(label)}</button>`;
const anchor = (label, page, look = 'outline') => `<a class="button ${look}" href="#${page}">${esc(label)}</a>`;
const pill = (label, style = '') => `<span class="pill ${style}">${esc(label)}</span>`;
const empty = text => `<p class="empty">${esc(text)}</p>`;
const actions = (...content) => `<div class="actions">${content.join('')}</div>`;
const list = (entries, renderer, fallback) => entries.length ? entries.map(renderer).join('') : empty(fallback);
const panel = (title, content, className = '') => `<section class="panel ${className}"><h2>${esc(title)}</h2>${content}</section>`;
const row = (title, meta, buttons = '') => `<div class="row"><div><strong>${esc(title)}</strong>${meta ? `<small class="muted">${esc(meta)}</small>` : ''}</div>${buttons}</div>`;
const page = (title, description, content, controls = '') => `<section class="shell section"><div class="section-head"><div>
  <h1>${esc(title)}</h1>${description ? `<p>${esc(description)}</p>` : ''}</div>${controls}</div>${content}</section>`;
const grid = (entries, render, fallback, size = '') => entries.length ? `<div class="grid ${size}">${entries.map(render).join('')}</div>` : empty(fallback);
const asset = path => window.spektrEmbeddedAssets?.[path] || './assets/' + path;
const rankCrystal = rank => `<img class="rank-crystal" data-rank="${Number.isInteger(rank) ? rank : -1}"
  src="${asset('crystal-poster.webp')}" width="100" height="100" alt="">`;
const roomKeys = ['lilac', 'red', 'yellow', 'green'];
const roomTone = zone => roomKeys.includes(zone) ? 'room-tone room-' + zone : 'room-tone';
const roomLabel = zone => data.zones?.[zone]?.split(' (')[0] || 'Другая площадка';
const roomPill = zone => pill(roomLabel(zone), roomTone(zone));
const statusPill = status => pill(statuses[status] || '', statusTones[status]);

function route() {
  const key = location.hash.slice(1);
  if (key === 'zones') {
    calendarMode = 'calendar';
    history.replaceState(null, '', '#events');
    return 'events';
  }
  return Object.hasOwn(navItems, key) ? key : 'home';
}

function art(entry, index, symbol = '✦') {
  if (preview) return preview.art(entry, esc);
  const tone = ['ink', 'sun', 'lilac'].includes(entry.art) ? entry.art : ['pink', 'green', 'lilac'][index % 3];
  const picture = entry.image || (entry.art ? '/event-' + tone + '.webp' : '');
  return `<div class="art ${tone}">${picture
    ? `<img src="${esc(picture)}" alt="" width="480" height="220" loading="lazy">`
    : `<span class="art-mark" aria-hidden="true">${symbol}</span>`}</div>`;
}

function eventCard(event, index) {
  return `<article class="card ${roomTone(event.zone)}">${art(event, index)}<div class="card-body">
    <div class="pill-row">${pill(prettyDate(event.date) + ' · ' + event.time, roomTone(event.zone))}
      ${event.zone ? roomPill(event.zone) : ''}${event.response ? pill(responses[event.response], responseTones[event.response]) : ''}</div>
    <h3>${esc(event.title)}</h3><p>${esc(event.place)}</p>
    ${actions(button('Подробнее ↗', 'eventDetail', event.id), editable() ? button('Изменить', 'event', event.id) : '')}
  </div></article>`;
}

function requiredRank(task) {
  const rank = data.taskAccess?.[task.difficulty]?.rank;
  return data.me?.role === 'member' && data.me.rank < rank ? data.rankNames[rank] : '';
}

function taskCard(task) {
  const booking = (data.bookings || []).find(b => b.taskId === task.id && b.userId === data.me?.id &&
    (['reserved','confirmed'].includes(b.status) || (b.status === 'done' && (!task.code || task.once))));
  return `<article class="card"><div class="card-body">
    <div class="pill-row">${pill(levels[task.difficulty], difficultyTones[task.difficulty])}${pill('+' + fmt.format(task.points) + ' СК', 'sun')}</div>
    <h3>${esc(task.title)}</h3><p>${esc(task.summary)}</p>
    ${task.archived ? pill('В архиве', 'neutral') : booking ? statusPill(booking.status) : requiredRank(task) ? `<p>Уровень «${requiredRank(task)}»</p>` : task.available !== null ? `<p>Свободных мест: ${task.available}</p>` : ''}
    ${actions(button('О задании ↗', 'taskDetail', task.id), editable() ? button('Изменить', 'task', task.id) : '')}
  </div></article>`;
}

function giftCard(gift, index) {
  return `<article class="card">${art(gift, index, '✷')}<div class="card-body">
    <div class="pill-row">${pill(categories[gift.category], categoryTones[gift.category])}${pill(fmt.format(gift.price) + ' СК', 'sun')}</div>
    <h3>${esc(gift.title)}</h3><p>${gift.archived ? 'В архиве' : gift.stock ? 'В наличии: ' + gift.stock : 'Нет в наличии'}</p>
    ${actions(button('О награде ↗', 'giftDetail', gift.id), editable() ? button('Изменить', 'gift', gift.id) : '')}
  </div></article>`;
}

function newsCard(post, index) {
  return `<article class="card">${post.image ? art(post, index) : ''}<div class="card-body">
    <span class="card-meta">${prettyDate(post.createdAt)}</span><h3>${esc(post.title)}</h3>
    <p>${esc(post.description.length > 180 ? post.description.slice(0, 180) + '…' : post.description)}</p>
    ${actions(button('Читать ↗', 'newsDetail', post.id), editable() ? button('Изменить', 'news', post.id) : '')}
  </div></article>`;
}

function upcoming() {
  const today = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
  return data.events.filter(event => event.date >= today).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
}

const seasonScales = [
  { key:'brightness', name:'Яркость', target:15000, unit:'СК', description:'Все Спектр-коины, заработанные участниками за сезон. Траты не уменьшают шкалу.' },
  { key:'impulse', name:'Импульс', target:300, unit:'заданий', description:'Все задания, выполнение которых команда подтвердила в этом сезоне.' },
  { key:'constellation', name:'Созвездие', target:10, unit:'участников', description:'Участники, впервые достигшие Люминофора или более высокого уровня в этом сезоне.' },
];

function aboutSpace() {
  return `<section class="shell about-space" aria-labelledby="about-title">
    <div class="about-copy">
      <h2 id="about-title">О НАС</h2>
      <p><strong>СПЕКТР</strong> — открытое пространство на базе Молодёжного центра «Современник».</p>
      <p>Здесь мы работаем с проявлениями стресса с помощью хромотерапии. На занятиях исследуем, как разные цвета влияют на настроение и эмоции.</p>
      <p>Можно провести своё событие, поучиться, поработать или просто зайти перекусить.</p>
    </div>
    <ul class="about-program" aria-label="Чем можно заняться в Спектре">
      <li><span>Трансформационные игры</span> <span>и тренинги</span>
        <p>Изучаем эмоции и работаем над личностным развитием с элементами арт-терапии.</p></li>
      <li><span>Творческие мастер-классы</span>
        <p>Пробуем фото- и видеосъёмку, занимаемся декоративно-прикладным творчеством.</p></li>
      <li><span>Йога</span> <span>и танцевальные практики</span></li>
      <li><span>Разговорный клуб в темноте</span></li>
    </ul>
  </section>`;
}

function livingStory() {
  return `<details class="living-results" id="living-story">
    <summary id="living-story-toggle">Предыстория «Живого Спектра»</summary>
    <article class="story-copy">
      <h2>Живой Спектр</h2>
      <p><strong>«Спектр» — это призма.</strong> Сама по себе она не светит: свет приносят люди. Каждый визит, каждое дело, каждая победа участника — луч, который проходит сквозь призму и окрашивается в цвет.</p>
      <p><strong>Пока лучи идут по одному — они рассеиваются.</strong> Чтобы призма собрала полный спектр, нужно много света — от разных людей, в разных местах, в разные дни.</p>
      <p><strong>Один — это луч. Вместе — это спектр.</strong></p>
      <p>У каждого сезона есть миссия — цвет, который сообщество зажигает вместе: баллами за дела, выполненными заданиями и теми, кто вырос в свете. <strong>Когда все три шкалы горят — спектр зажжён</strong>, и пространство празднует то, что выбрало само сообщество.</p>
      <p>Но каждый год 31 августа призма тускнеет. Свет сезона гаснет — но не пропадает: он превращается в <strong>угли</strong>, из которых загорается следующий сезон.</p>
      <p>Каждый год Спектр раскрывает новые свойства призмы. Первый год — год смешения: лучи встречаются, пересекают друг друга, меняются цветами. Что произойдёт, когда лучи начнут собираться в созвездия — вы узнаете, когда сами будете готовы.</p>
      <h3>Игровая валюта</h3>
      <p><strong>Спектр-коин (СК)</strong> — балл, который ты получаешь за успешно выполненное задание.</p>
      <p><strong>Угли</strong> — Спектр-коины, которые сгорели 31 августа. Их по-прежнему можно обменять на подарки.</p>
    </article>
  </details>`;
}

function livingIntro() {
  const progress = data.progress;
  const intensity = scale => Math.max(0, Math.min(1, (progress?.[scale.key] ?? 0) / scale.target));
  const lit = progress && seasonScales.every(scale => intensity(scale) === 1);
  const lightLevels = seasonScales.map(intensity).join(',');
  const season = progress?.season ? progress.season + ' / ' + (progress.season + 1) : '';
  const scales = progress ? seasonScales.map(scale => {
    const number = progress[scale.key];
    return `<article class="living-scale" data-scale="${scale.key}">
      <h3><span aria-hidden="true"></span>${scale.name}</h3>
      <p class="living-count"><strong>${fmt.format(number)}</strong> <span>из ${fmt.format(scale.target)} ${scale.unit}</span></p>
      <progress aria-label="${scale.name}" value="${Math.min(number, scale.target)}" max="${scale.target}"></progress>
      <p>${scale.description}</p>
    </article>`;
  }).join('') : `<p role="status">${loading ? 'Загружаем прогресс сезона…' : 'Прогресс появится, когда восстановится соединение.'}</p>`;
  const ranking = progress?.ranking;
  const standings = ranking?.length ? `<table class="living-table"><thead><tr>
    <th scope="col">Место</th><th scope="col">Участник</th><th scope="col">Статус</th><th scope="col">СК за сезон</th>
    </tr></thead><tbody>${ranking.map((entry, index) => `<tr${entry.own ? ' class="own"' : ''}>
      <td>${index + 1}</td><th scope="row">${esc(entry.name)}${entry.own ? ' <small>Ты</small>' : ''}</th>
      <td>${esc(data.rankNames[entry.rank] || 'Новичок')}</td><td>${fmt.format(entry.points)}</td>
    </tr>`).join('')}</tbody></table>` : ranking ? '<p>В этом сезоне пока нет участников.</p>' : data.me ? '' :
    `<p>Войди, чтобы увидеть участников, их статусы и очки за сезон.</p>${button(staticDemo ? 'Демо-кабинеты ↗' : 'Войти', 'login')}`;
  const me = data.me;
  return `<div class="living-page">
    <section class="living-hero" aria-labelledby="living-title">
      <div class="living-scene" data-light-levels="${lightLevels}" aria-hidden="true">
        <img src="${asset('living-pyramid.webp')}" alt="" width="1536" height="1024" fetchpriority="high">
        <canvas></canvas>
      </div>
      <div class="shell living-hero-copy">
        <p class="living-kicker">Год смешения${season ? ' · ' + season : ''}</p>
        <h1 id="living-title">Живой <br>Спектр</h1>
        <p class="living-lead">Один — это луч. <strong>Вместе — это спектр.</strong></p>
        <p class="living-description">Посещай события, выполняй задания и повышай ранг. Каждый вклад добавляет свет, а вместе мы зажигаем призму.</p>
        ${lit ? '<p class="living-lit">Спектр зажжён!</p>' : ''}
        ${me?.role === 'member' ? anchor(fmt.format(me.balance) + ' СК на балансе', 'profile') : ''}
        ${data.demo && document.documentElement.hasAttribute('data-prism-preview') ? `<details class="prism-demo"${demoPrismLevel !== null ? ' open' : ''}>
          <summary id="prism-demo-toggle">Показать окрашивание призмы</summary>
          <label for="prism-demo-level">Заполнение <output for="prism-demo-level">${demoPrismLevel ?? 0}%</output></label>
          <input id="prism-demo-level" type="range" min="0" max="100" step="1" value="${demoPrismLevel ?? 0}">
        </details>` : ''}
      </div>
    </section>
    <div class="shell living-folds">
    ${livingStory()}
    <details class="living-results" id="living-results">
      <summary id="living-results-toggle">Итоги сезона и рейтинг</summary>
      <section class="living-section">
        <h2>Три шкалы развития</h2><div class="living-scales">${scales}</div>
      </section>
      <section class="living-section living-ranking">
        <h2>Рейтинг участников</h2><p>Места зависят от того, сколько СК заработано за текущий сезон.</p>
        ${standings}
      </section>
    </details>
    </div>
  </div>`;
}

function partnersPage() {
  if (!data.partners?.length) return page('Наши партнёры', '', empty(loading ? 'Загрузка…' : 'Партнёры пока не добавлены.'));
  return `<section class="shell section" data-section="partners">
    <div class="section-head"><h1>Наши партнёры</h1></div>
    ${grid(data.partners, item => `<button class="card partner-card" type="button" data-open="partnerDetail" data-id="${esc(item.id)}" aria-haspopup="dialog">
      <span class="art"><img loading="lazy" src="${esc(item.image || asset(item.cover))}" alt=""></span>
      <span class="partner-name">${esc(item.title)}<span aria-hidden="true">↗</span></span>
    </button>`, '')}
  </section>`;
}

function partnerContacts(value) {
  return (value || 'Контакты пока не указаны.').split('\n').map(line => {
    const text = line.trim();
    if (/^https:\/\/[^\s]+$/i.test(text))
      return `<a href="${esc(text)}" target="_blank" rel="noopener noreferrer">${esc(text)} ↗</a>`;
    if (/^\+?[\d ()-]{7,24}$/.test(text))
      return `<a href="tel:${text.replace(/[^+0-9]/g, '')}">${esc(text)}</a>`;
    return esc(text);
  }).join('<br>');
}

function partnerVideo(item) {
  return item.video ?? (item.clip ? asset(item.clip) : '');
}

function partnerDetail(id) {
  const item = byId(data.partners, id);
  if (!item) return;
  const video = partnerVideo(item);
  const cover = item.image || asset(item.cover);
  open(item.title, `<div class="stack partner-detail">
    ${video ? `<video controls autoplay muted playsinline poster="${esc(cover)}" aria-label="${esc(item.title)}"></video>` : detailsImage({ image:cover })}
    <p>${esc(item.description)}</p><h3>Запись и подробности</h3>
    <p>${partnerContacts(item.contacts)}</p>
    ${editable() ? button('Редактировать', 'partner', id) : ''}
  </div>`);
  const player = dialogContent.querySelector('video');
  if (player) {
    player.src = video;
    player.play().catch(() => { player.controls = true; });
  }
}

function partnerForm(id) {
  const item = byId(data.partners, id);
  if (!item || !editable()) return;
  form('Редактировать карточку партнёра', input('title', 'Название', item.title) +
    textarea('description', 'Описание', item.description) +
    textarea('contacts', 'Контакты для записи', item.contacts, false, 1000) + imageUploadField(item.image) +
    '<label class="field">Видео до 6 МБ · MP4 или WebM<input name="videoFile" type="file" accept="video/mp4,video/webm"></label>' +
    (partnerVideo(item) ? checkbox('removeVideo', 'Убрать видео и показывать обложку') : ''),
    async fd => {
      const { videoFile, removeVideo, ...fields } = await contentFields(fd);
      const videoUpload = await fileData(videoFile);
      if (videoUpload && !/^data:video\/(mp4|webm);base64,/.test(videoUpload)) throw new Error('Выбери MP4 или WebM.');
      await change('partner', { id, ...fields, videoUpload, removeVideo:Boolean(removeVideo) }, 'Карточка партнёра сохранена.');
    },
    'Сохранить', staticDemo ? 'Изменения сохраняются в этом браузере для всех демо-кабинетов.' : '');
}

function home() {
  const events = loading ? '<div class="grid" aria-label="Загружаем события"><div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div></div>'
    : grid(upcoming().slice(0, 3), eventCard, 'Ближайших событий пока нет. Новые встречи появятся в афише.');
  return livingIntro() + aboutSpace() +
    preview.section('Ближайшие события', 'Вся афиша', 'events', events) +
    (data.news.length ? preview.section('Новости', 'Все новости', 'news', grid([...data.news].reverse().slice(0, 3), newsCard, '')) : '');
}

function filterButton(label, filter, value, active) {
  return `<button type="button" class="button outline" data-filter="${filter}" data-value="${value}" aria-pressed="${active}">${esc(label)}</button>`;
}

function eventsPage() {
  const calendar = calendarMode === 'calendar';
  const entries = calendar ? data.events.filter(e => e.date.startsWith(month) && (!selectedDay || selectedDay === e.date))
    .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time)) : upcoming();
  return page('Афиша и бронь', 'Время указано по Новосибирску.',
    `<div class="filters">${filterButton('Ближайшие', 'calendar', 'list', !calendar)}
    ${filterButton('Календарь', 'calendar', 'calendar', calendar)}
    ${calendar ? `<label class="date-picker">Месяц <input id="month" type="month" min="2000-01" max="2120-12" value="${esc(month)}"></label>` : ''}</div>
    ${calendar ? bookingCalendar() + '<h2 class="calendar-heading">События</h2>' : ''}
    ${grid(entries, eventCard, 'На выбранные даты событий пока нет.')}`,
    actions(data.me && !editable() ? button('Предложить идею', 'idea') : '',
      isStaff() ? button('Создать событие', 'event', '', 'ink') : ''));
}

const zoneLabels = { pending: 'Заявка на бронь', confirmed: 'Бронь подтверждена', event: 'Открытое событие',
  training: 'Закрытая тренировка', rejected:'Заявка отклонена', cancelled:'Бронь отменена' };
const zoneKind = item => item.type === 'booking' ? item.status : item.type;
const zoneBadge = (kind, zone) => `<span class="pill room-status booking-${kind} ${roomTone(zone)}">
  <i aria-hidden="true"></i>${zoneLabels[kind]}</span>`;

function roomLegend() {
  return `<div class="pill-row room-legend" aria-label="Цвета помещений">${Object.keys(data.zones || {}).map(roomPill).join('')}</div>`;
}

function calendarDay(date, day, filter, selection, items) {
  const marks = new Map(items.map(item => [String(item.zone) + ':' + zoneKind(item), item]));
  const descriptions = [...marks.values()].map(item => roomLabel(item.zone) + ' — ' + zoneLabels[zoneKind(item)]);
  const rooms = [...new Set(items.map(item => item.zone))];
  return `<button type="button" class="${rooms.length === 1 ? 'room-day ' + roomTone(rooms[0]) : ''}" data-filter="${filter}" data-value="${date}"
    aria-pressed="${selection === date}" aria-label="${esc([prettyDate(date), ...descriptions].join(', '))}">
    ${day}${marks.size ? `<span class="zone-dots" aria-hidden="true">${[...marks.values()].map(item =>
      `<i class="${roomTone(item.zone)} booking-${zoneKind(item)}"></i>`).join('')}</span>` : ''}
    </button>`;
}

function bookingSummary(item) {
  return prettyDate(item.date) + ' · ' + item.start + '–' + item.end;
}

function pendingRoomBookings() {
  return panel('Заявки на бронирование', `<div class="rows">${list((data.zoneSchedule || []).filter(item =>
    item.type === 'booking' && item.status === 'pending'), item => row(roomLabel(item.zone), bookingSummary(item),
    actions(zoneBadge('pending', item.zone), button('Рассмотреть', 'reviewZoneBooking', item.id))), 'Новых заявок на бронирование нет.')}</div>`);
}

function bookingCalendar() {
  const [year, mon] = month.split('-').map(Number);
  const offset = (new Date(Date.UTC(year, mon - 1, 1)).getUTCDay() + 6) % 7;
  const count = new Date(Date.UTC(year, mon, 0)).getUTCDate();
  const scheduled = (data.zoneSchedule || []).filter(item => item.date.startsWith(month))
    .sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
  const marks = scheduled.concat(data.events.filter(event => !event.zone && event.date.startsWith(month))
    .map(event => ({ date:event.date, type:event.scheduleType || 'event' })));
  const calendar = `<div class="calendar" aria-label="Дни месяца">${['Пн','Вт','Ср','Чт','Пт','Сб','Вс'].map(d => `<span class="weekday">${d}</span>`).join('')}
    ${'<span></span>'.repeat(offset)}${Array.from({ length: count }, (_, i) => {
      const day = month + '-' + String(i + 1).padStart(2, '0');
      return calendarDay(day, i + 1, 'day', selectedDay, marks.filter(item => item.date === day));
    }).join('')}</div>`;
  const cards = Object.entries(data.zones || {}).map(([zone, title]) => {
    const entries = scheduled.filter(item => item.zone === zone && (!selectedDay || item.date === selectedDay));
    const rows = list(entries, item => row(
      bookingSummary(item), item.title,
      actions(zoneBadge(zoneKind(item), zone),
        editable() && zoneKind(item) === 'pending' ? button('Рассмотреть', 'reviewZoneBooking', item.id) : '',
        item.type === 'booking' && (item.own || editable()) ? button('Отменить', 'cancelZoneBooking', item.id) : '')
    ), 'Занятых интервалов нет.');
    return panel(title, `<div class="rows">${rows}</div>` +
      (data.me?.role === 'member' ? actions(button('Подать заявку', 'zoneBooking', zone)) : ''), 'room-panel ' + roomTone(zone));
  });
  const history = (data.myZoneBookings || []).filter(item => ['rejected', 'cancelled'].includes(item.status));
  return `${roomLegend()}<div class="pill-row room-legend" aria-label="Статусы в календаре">${['pending','confirmed','event','training'].map(kind => zoneBadge(kind)).join('')}</div>${calendar}
    <h2 class="calendar-heading">Бронирование зон</h2>
    ${!data.me ? actions(button(staticDemo ? 'Демо-кабинеты ↗' : 'Войти для бронирования', 'login')) : ''}
    ${cards.length ? `<div class="grid two">${cards.join('')}</div>` : empty('Расписание будет доступно после обновления демо.')}
    ${history.length ? panel('Прошлые заявки', history.map(item => row(roomLabel(item.zone), bookingSummary(item), zoneBadge(item.status, item.zone))).join('')) : ''}`;
}

function tasksPage() {
  const entries = data.tasks.filter(t => (!t.archived || editable()) && (!difficultyFilter || t.difficulty === difficultyFilter));
  return page('Задания', 'Выбери дело по силам и зарабатывай Спектр-коины.',
    `<div class="filters">${Object.entries({ '': 'Все', ...levels }).map(([key, name]) => filterButton(name, 'difficulty', key, key === difficultyFilter)).join('')}</div>
    ${grid(entries, taskCard, 'В этой категории пока нет заданий.')}`, editable() ? button('Создать задание', 'task', '', 'ink') : '');
}

function marketPage() {
  const entries = data.gifts.filter(g => !marketFilter || g.category === marketFilter);
  return page('Спектр-маркет', data.me?.role === 'member' ? 'На балансе ' + fmt.format(data.me.balance) + ' СК.' : 'Подарки, которые можно забронировать за Спектр-коины.',
    `<div class="filters">${Object.entries({ '': 'Все награды', ...categories }).map(([key, label]) => filterButton(label, 'market', key, key === marketFilter)).join('')}</div>
    ${grid(entries, giftCard, 'В этой категории пока нет наград.')}`, editable() ? button('Добавить награду', 'gift', '', 'ink') : '');
}

function newsPage() {
  return page('Новости', '', grid([...data.news].reverse(), newsCard, 'Публикаций пока нет.'),
    editable() ? button('Создать новость', 'news', '', 'ink') : '');
}

const requiresLogin = (title) => page(title, '', panel('Войди в «Спектр»', actions(button('Войти', 'login', '', 'ink'), button('Зарегистрироваться', 'register'))));

function profilePage() {
  const me = data.me;
  if (!me) return requiresLogin('Мой профиль');
  const isMember = me.role === 'member';
  const fullName = [me.first, me.last].filter(Boolean).join(' ');
  const rank = data.rankNames[me.rank] || 'Новичок';
  const myBookings = data.bookings.filter(b => b.userId === me.id && b.status !== 'expired');
  const myGifts = data.redemptions.filter(r => r.userId === me.id);
  const history = data.ledger;
  const next = data.rankNames[me.rank + 1];
  const roleRequest = data.requests.find(r => r.type === 'role' && r.author === me.id && r.status === 'pending');
  const sections = [
    panel('Профиль', `<div><span class="avatar">${me.photo ? `<img src="${esc(me.photo)}" alt="">`
      : esc(me.first[0] + (me.last?.[0] || ''))}</span><strong>${esc(fullName)}</strong></div>
      <p class="muted">${esc(me.email)}${me.title ? ' · ' + esc(me.title) : ''}</p>
      ${me.phone ? `<p>${esc(me.phone)}</p>` : ''}${me.birthday ? `<p>Дата рождения · ${prettyDate(me.birthday)} ${esc(me.birthday.slice(0, 4))}</p>` : ''}
      ${me.about ? '<p>' + esc(me.about) + '</p>' : ''}${actions(button('Редактировать', 'profile'), button('Настройки', 'settings'))}`),
    isMember ? panel('Мой ранг', `<p class="score">${esc(rank)}</p><p class="muted">${next ? 'Следующий ранг · ' + esc(next) : 'Высший ранг'}</p>
      ${button('Условия рангов', 'ranks')}${rankCrystal(me.rank)}`, 'tinted rank-panel') : panel('Моя роль', `<p>${esc(roleNames[me.role])}</p>`, 'tinted'),
  ];
  if (editable() && data.partners?.length) sections.push(panel('Наши партнёры',
    `<div class="rows">${data.partners.map(item => row(item.title, item.contacts || 'Контакты пока не указаны',
      button('Редактировать', 'partner', item.id))).join('')}</div>`));
  if (isMember) sections.push(panel('Мои успехи', `<p class="score">${fmt.format(me.balance)} СК</p>
    <p>За всё время · ${fmt.format(me.earned)} СК</p><p>Угольки · ${fmt.format(me.coals || 0)}</p>
    <div class="pill-row">${Object.entries(me.counts).map(([key, count]) => pill(levels[key] + ' · ' + count, difficultyTones[key])).join('')}</div>${button('Правила сгорания', 'burn')}`),
    panel('История баллов', `<div class="rows">${list(history, l => row(l.reason, (l.amount > 0 ? '+' : '') + fmt.format(l.amount) + ' СК · ' + timeStamp(l.createdAt)), 'Операций пока нет.')}</div>`),
    panel('Мои брони заданий', `<div class="rows">${list(myBookings, b => row(byId(data.tasks, b.taskId)?.title || 'Задание',
      statuses[b.status] + (b.status === 'reserved' ? ' · до ' + timeStamp(b.expires) : ''),
      byId(data.tasks, b.taskId) ? button('Открыть', 'taskDetail', b.taskId) : ''), 'тут пока ничего нет (')}</div>`),
    panel('Мои награды', `<div class="rows">${list(myGifts, r => row(r.title, statuses[r.status]), 'тут пока ничего нет (')}</div>`));
  if (data.stats) sections.push(panel('Статистика пространства', `<div class="rows">
    ${row('Участники', String(data.stats.people))}${row('Заработано за календарный год', fmt.format(data.stats.earned) + ' СК')}
    ${data.stats.tasks.map((n, i) => row(['Простые задания','Средние задания','Сложные задания'][i], String(n))).join('')}
    ${row('Новички', String(data.stats.beginners))}${data.stats.ranks.map((n, i) => row(data.rankNames[i], String(n))).join('')}</div>`));
  sections.push(panel('Мои заявки', `<div class="rows">${list(data.requests.filter(r => r.author === me.id), r => row(r.title, statuses[r.status]), 'Заявок пока нет.')}
    ${list(data.inReview.filter(e => e.author === me.id), e => row(e.title, statuses[e.status]), '')}</div>
    ${actions(!editable() && !roleRequest ? button('Подать заявку в модераторы', 'roleRequest') : '', button('Поддержка', 'support'))}`));
  return page(fullName, roleNames[me.role], `<div class="grid two">${sections.join('')}</div>`);
}

function moderationPage() {
  if (!isStaff()) return requiresLogin('Модерация');
  const sections = [panel('События', actions(button('Создать событие', 'event', '', 'ink'))),
    panel('Спектр-коины', actions(button('Начислить баллы', 'award'), button('Назначить штраф 5%', 'penalty'), button('Отметить выполнение', 'completeTask')))];
  if (editable()) {
    sections.push(
      pendingRoomBookings(),
      panel('Проверка событий', `<div class="rows">${list(data.inReview.filter(e => e.status === 'pending' || e.staffReview === 'pending'),
        e => row(e.title, person(e.author) + ' · ' + prettyDate(e.date) + (e.status === 'published' ? ' · Опубликовано' : ''), button('Проверить', 'reviewEvent', e.id)), 'Новых событий для проверки нет.')}</div>`),
      panel('Идеи и поддержка', `<div class="rows">${list(data.requests.filter(r => r.type !== 'role' && r.status === 'pending'),
        r => row(r.title, person(r.author) + ' · ' + (r.type === 'idea' ? 'Идея' : 'Поддержка'), button('Рассмотреть', 'reviewRequest', r.id)),
        'Новых обращений нет.')}</div>`),
      panel('Брони заданий', `<div class="rows">${list(data.bookings.filter(b => b.status === 'reserved' || b.status === 'confirmed'),
        b => row(byId(data.tasks, b.taskId)?.title || 'Задание', person(b.userId) + ' · ' + statuses[b.status],
          b.status === 'reserved' ? button('Подтвердить', 'confirmTask', b.id) : button('Начислить за выполнение', 'bookingComplete', b.id)),
        'тут пока ничего нет (')}</div>`),
      panel('Выдача наград', `<div class="rows">${list(data.redemptions.filter(r => r.status === 'reserved'),
        r => row(r.title, person(r.userId) + ' · ' + r.price + ' СК', button('Обработать', 'reviewRedemption', r.id)),
        'тут пока ничего нет (')}</div>`),
      panel('Материалы', actions(button('Создать задание', 'task'), button('Создать новость', 'news'), button('Добавить награду', 'gift'), button('Зачесть наставничество', 'mentor'))));
  }
  return page('Модерация', roleNames[data.me.role], `<div class="grid two">${sections.join('')}</div>`);
}

function ownerPage() {
  if (data.me?.role !== 'owner') return requiresLogin('Управление');
  const members = data.directory.filter(u => u.role === 'member').sort((a, b) => b.earned - a.earned);
  const staff = data.directory.filter(u => u.role !== 'member' && u.role !== 'owner');
  const queue = data.requests.filter(r => r.type === 'role' && r.status === 'pending');
  return page('Управление', 'Владелец пространства', `<div class="grid two">
    ${pendingRoomBookings()}
    ${panel('Заявки в модераторы', `<div class="rows">${list(queue, r => row(person(r.author), timeStamp(r.createdAt), button('Рассмотреть', 'reviewRequest', r.id)),
      'Новых заявок нет.')}</div>`)}
    ${panel('Модераторы и специалисты', `<div class="rows">${list(staff, u => row(u.name, roleNames[u.role], button('Роль', 'role', u.id)), 'Команда пока пуста.')}</div>`)}
    ${panel('Участники', `<div class="rows">${list(members, (u, i) => row((i + 1) + '. ' + u.name,
      (data.rankNames[u.rank] || 'Новичок') + ' · заработано ' + fmt.format(u.earned) + ' СК', button('Роль', 'role', u.id)), 'Участников пока нет.')}</div>`)}
    ${panel('Настройки программы', actions(button('Пороги рангов', 'rankSettings'), button('Передать управление', 'transfer')))}
  </div>`);
}

function chatName(chat) {
  return chat.group ? chat.title : person(chat.members.find(id => id !== data.me.id));
}

function chatMessages(chat) {
  return list(chat.messages, m => `<div class="message ${m.author === data.me.id ? 'mine' : ''}"><small>${esc(person(m.author))} · ${timeStamp(m.createdAt)}</small>
    ${m.text ? `<p>${esc(m.text)}</p>` : ''}
    ${m.media ? m.video ? `<video controls preload="metadata" src="/api/media/${esc(m.media)}"></video>`
      : `<img loading="lazy" src="/api/media/${esc(m.media)}" alt="Вложение в сообщении">` : ''}</div>`, 'Начни разговор.');
}

function chatsPage() {
  if (!data.me) return requiresLogin('Сообщения');
  const chat = byId(data.chats, selectedChat);
  return page('Сообщения', '', `<div class="grid two">
    ${panel('Чаты', `<div class="rows">${list(data.chats, c => row(chatName(c), c.messages.at(-1)?.text.slice(0, 90) || '',
      button('Открыть', 'chatChoose', c.id)), 'Личных и групповых чатов пока нет.')}</div>`)}
    ${chat ? panel(chatName(chat), `<div class="conversation" id="conversation" role="log" aria-label="Сообщения чата">${chatMessages(chat)}</div>
      <form id="message-form"><p class="form-error" role="alert"></p>${textarea('text', 'Сообщение', '', false, 3000)}
      <label class="field">Фото, мем или видео до 6 МБ <input type="file" name="file" accept="image/png,image/jpeg,image/webp,image/gif,video/mp4,video/webm"></label>
      <button type="submit" class="button ink">Отправить</button></form>`) : empty('Выбери чат или начни новый.')}
  </div>`, actions(button('Написать', 'chat', '', 'ink'), button('Создать группу', 'group')));
}

const renderers = { home, events: eventsPage, partners: partnersPage, tasks: tasksPage, market: marketPage, news: newsPage,
  profile: profilePage, chats: chatsPage, moderation: moderationPage, owner: ownerPage, privacy: privacyPage };

function render(options = {}) {
  const key = route();
  const me = data.me;
  document.querySelector('#demo-label').hidden = !data.demo;
  const pages = ['home', 'events', 'tasks', 'market', 'news', 'partners'];
  if (me) pages.push('chats');
  if (isStaff()) pages.push('moderation');
  if (me?.role === 'owner') pages.push('owner');
  document.documentElement.dataset.theme = me?.settings.theme || 'light';
  const nav = document.querySelector('#nav');
  const nextNav = pages.map(k => `<a href="#${k}"${k === key ? ' aria-current="page"' : ''}>${navItems[k]}</a>`).join('');
  if (nextNav !== nav.innerHTML) nav.innerHTML = nextNav;
  const top = document.querySelector('#top-actions');
  const unread = me?.settings.alerts && data.alerts.some(alert => !alert.read);
  const accountActions = me ? `<button class="icon-button" aria-label="Уведомления${unread ? ', есть новые' : ''}" data-open="alerts">${icon('bell')}${unread ? '<span class="notice-dot"></span>' : ''}</button>
    <a class="icon-button" href="#profile" aria-label="Мой профиль"${key === 'profile' ? ' aria-current="page"' : ''}>${icon('user')}</a>` :
    button(staticDemo ? 'Демо-кабинеты ↗' : 'Войти ↗', 'login', '', 'ink');
  const nextTop = accountActions;
  if (top.dataset.rendered !== nextTop) {
    top.innerHTML = nextTop;
    top.dataset.rendered = nextTop;
  }
  if (options.background && document.activeElement?.closest('#message-form')) {
    const chat = route() === 'chats' && byId(data.chats, selectedChat);
    const log = document.querySelector('#conversation');
    if (chat && log && log.innerHTML !== chatMessages(chat)) {
      const nearBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 65;
      log.innerHTML = chatMessages(chat);
      if (nearBottom) log.scrollTop = log.scrollHeight;
    }
    return;
  }
  const active = document.activeElement;
  const focusId = active?.id;
  const focusData = active?.dataset;
  const html = renderers[key]();
  if (renderedMain !== html) {
    const previousScene = main.querySelector('.living-scene');
    const openFolds = main.querySelectorAll('.living-folds details[open]');
    main.innerHTML = html;
    renderedMain = html;
    const nextScene = main.querySelector('.living-scene');
    if (nextScene) for (const fold of openFolds) document.getElementById(fold.id).open = true;
    if (previousScene && nextScene && livingPrism) {
      nextScene.replaceWith(previousScene);
      livingPrism.setLevels(demoPrismLevel === null ? nextScene.dataset.lightLevels :
        Array(3).fill(demoPrismLevel / 100).join(','));
    } else {
      livingPrism?.dispose();
      if (!nextScene) demoPrismLevel = null;
      livingPrism = nextScene ? window.mountLivingPrism(nextScene) : undefined;
    }
    const log = document.querySelector('#conversation');
    if (log) log.scrollTop = log.scrollHeight;
    if (!options.route) {
      if (focusId) document.getElementById(focusId)?.focus({ preventScroll: true });
      else if (focusData?.filter) [...main.querySelectorAll('[data-filter]')].find(
        node => node.dataset.filter === focusData.filter && node.dataset.value === focusData.value)?.focus({ preventScroll: true });
      else if (focusData?.open) [...main.querySelectorAll('[data-open]')].find(
        node => node.dataset.open === focusData.open && node.dataset.id === focusData.id)?.focus({ preventScroll: true });
    }
  }
  document.title = key === 'home' ? 'Спектр — от Искры до Спектра' : navItems[key] + ' — Спектр';
}

function toast(message) {
  const node = document.querySelector('#toast');
  node.textContent = message;
  node.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { node.hidden = true; }, 4500);
}

function online(ok) {
  connection.hidden = ok;
  connection.innerHTML = ok ? '' : `Сервер временно недоступен. ${button('Повторить', 'retry')}`;
}

async function api(path, body) {
  if (staticDemo) return staticDemo.request(path, body);
  let response;
  try {
    response = await fetch('/api/' + path, {
      ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json', ...(body.action === 'partner' ? { 'X-Partner-Upload':'1' } : {}) }, body: JSON.stringify(body) } : {}),
      cache: 'no-store', signal: AbortSignal.timeout(body?.videoUpload ? 90000 : 10000),
    });
  } catch {
    online(false);
    const error = new Error('Соединение прервалось. Проверь интернет и повтори попытку.');
    error.retryable = true;
    throw error;
  }
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload) {
    const error = new Error(payload?.error || 'Сервер временно недоступен.');
    error.retryable = response.status >= 500 || !payload;
    if (error.retryable) online(false);
    throw error;
  }
  return payload;
}

async function refresh(background = false) {
  const sequence = ++requestSequence;
  try {
    const next = await api('state');
    if (sequence !== requestSequence) return;
    data = next;
    loading = false;
    online(true);
    render({ background });
  } catch {
    if (sequence !== requestSequence) return;
    loading = false;
    online(false);
    render({ background });
  }
}

async function sync() {
  if (document.hidden) return;
  try {
    const result = await api('revision');
    if (data.revision !== result.revision || data.progress?.season !== result.season ||
      (data.me?.id || null) !== result.user || !connection.hidden) await refresh(true);
  } catch {
    online(false);
  }
}

function open(title, content, submit = null) {
  document.querySelector('#dialog-title').textContent = title;
  dialogContent.querySelector('video')?.pause();
  dialogContent.innerHTML = content;
  dialog.scrollTop = 0;
  submitHandler = submit;
  if (!dialog.open) dialog.showModal();
  const initial = dialogContent.querySelector('input,select,textarea');
  (initial || document.querySelector('#close-dialog')).focus();
}

function form(title, fields, submit, label = 'Сохранить', note = '', extra = '') {
  open(title, `<form id="dialog-form">${note ? `<p class="muted">${esc(note)}</p>` : ''}
    <p class="form-error" role="alert"></p>${fields}<button class="button ink" type="submit">${esc(label)}</button></form>${extra}`, submit);
}

function input(name, label, value = '', options = {}) {
  const { type = 'text', required = true, max = 160, min, maxValue, autocomplete } = options;
  return `<label class="field">${esc(label)}<input name="${name}" type="${type}" value="${esc(value)}" maxlength="${max}"
    ${required ? 'required' : ''} ${min != null ? 'min="' + min + '"' : ''} ${maxValue != null ? 'max="' + maxValue + '"' : ''}
    ${autocomplete ? 'autocomplete="' + autocomplete + '"' : ''}></label>`;
}

function textarea(name, label, value = '', required = true, max = 4000) {
  return `<label class="field">${esc(label)}<textarea name="${name}" maxlength="${max}" ${required ? 'required' : ''}>${esc(value)}</textarea></label>`;
}

function select(name, label, options, value = '', { multiple = false, required = true, placeholder = 'Выбери вариант' } = {}) {
  return `<label class="field">${esc(label)}<select name="${name}" ${multiple ? 'multiple' : ''} ${required ? 'required' : ''}>
    ${multiple ? '' : `<option value="">${esc(placeholder)}</option>`}
    ${Object.entries(options).map(([key, text]) => `<option value="${esc(key)}" ${key === value ? 'selected' : ''}>${esc(text)}</option>`).join('')}
    </select></label>`;
}

const checkbox = (name, label, checked = false) => `<label class="check"><input type="checkbox" name="${name}" ${checked ? 'checked' : ''}>${esc(label)}</label>`;
const optional = { required:false };
const imageField = (value = '') => input('image', 'Ссылка на изображение', value, { type:'url', required:false, max:1500 });
const imageUploadField = current => `<label class="field">Изображение до 6 МБ
  <input type="file" name="imageFile" accept="image/png,image/jpeg,image/webp,image/gif"></label>` +
  (current ? detailsImage({ image: current }) + checkbox('removeImage', 'Удалить текущее изображение') : '');

async function contentFields(fd) {
  const { imageFile, removeImage, ...fields } = fromForm(fd);
  return { ...fields, imageUpload: await fileData(imageFile), removeImage: Boolean(removeImage) };
}
const numField = (name, label, value = '', min = 1, required = true) => input(name, label, value, { type:'number', min, required });
const profileOptions = (membersOnly = false) => Object.fromEntries((data.people || []).filter(p => p.id !== data.me?.id &&
  (!membersOnly || p.role === 'member')).map(p => [p.id, p.name]));
const fromForm = fd => Object.fromEntries(fd);

async function change(action, fields, message, { close = true, rerender = true } = {}) {
  const actor = data.me?.id;
  const signature = JSON.stringify({ action, ...fields });
  const requestId = pendingRetry?.actor === actor && pendingRetry.signature === signature
    ? pendingRetry.requestId
    : (globalThis.crypto.randomUUID?.() || globalThis.crypto.getRandomValues(new Uint8Array(18))
      .reduce((result, number) => result + number.toString(16).padStart(2, '0'), ''));
  let result;
  try {
    result = await api('action', { action, requestId, ...fields });
  } catch (error) {
    if (error.retryable) pendingRetry = { actor, signature, requestId };
    throw error;
  }
  if (pendingRetry?.requestId === requestId) pendingRetry = null;
  if (close) dialog.close();
  if (rerender) await refresh();
  if (message) toast(message);
  return result.result;
}

function auth(mode) {
  if (staticDemo) return open('Демо-кабинеты', actions(...Object.entries(roleNames).map(([role, label]) => button(label, 'demo', role))));
  const register = mode === 'register';
  const canRegister = data.demo || Boolean(data.privacy?.consentVersion);
  const privacyVersion = data.privacy?.consentVersion;
  if (register && !canRegister) return open('Регистрация',
    '<p>Самостоятельная регистрация пока закрыта.</p>' + anchor('Персональные данные', 'privacy'));
  const consent = register && !data.demo ? `<fieldset class="registration-consent">
    <legend>Согласие на обработку персональных данных</legend>
    <details><summary>Прочитать текст согласия</summary><p class="policy-text">${esc(data.privacy.consent)}</p></details>
    <label class="check"><input type="checkbox" name="privacyAccepted" required>Даю согласие на обработку персональных данных на указанных условиях</label>
  </fieldset>` : '';
  const fields = (register ? input('first', 'Отображаемое имя или псевдоним', '', { max:80, autocomplete:'nickname' }) : '') +
    input('email', 'Почта', '', { type:'email', max:254, autocomplete:'email' }) +
    input('password', 'Пароль', '', { type:'password', max:128, autocomplete:register ? 'new-password' : 'current-password' }) + consent;
  const demo = data.demo ? `<div class="divider"></div><p class="muted">Демо-аккаунты</p>
    ${actions(...Object.entries(roleNames).map(([role, label]) => button(label, 'demo', role)))}` : '';
  form(register ? 'Присоединиться к «Спектру»' : 'Войти в «Спектр»', fields, async fd => {
    const fields = fromForm(fd);
    if (register && !data.demo) {
      fields.privacyAccepted = fd.has('privacyAccepted');
      fields.privacyVersion = privacyVersion;
    }
    await api(mode, fields);
    dialog.close();
    await refresh();
    toast(register ? 'Аккаунт создан.' : 'Ты вошёл в «Спектр».');
  }, register ? 'Создать аккаунт' : 'Войти', register && data.demo ? 'Для демо используй псевдоним и тестовый адрес, например name@example.test.' : '',
  `<div class="divider"></div>${actions(
    register || canRegister ? button(register ? 'Уже есть аккаунт' : 'Зарегистрироваться', register ? 'login' : 'register') : '',
    anchor('Персональные данные', 'privacy'))}${demo}`);
}

function privacyPage() {
  const policy = data.privacy?.policy;
  const content = data.demo ? `<p>Для демонстрации используй вымышленные сведения. Готовые демо-кабинеты можно открыть без регистрации.</p>
    <h2>Что хранит демоверсия</h2>
    <p>В HTML встроены тестовые профили, события и сезонные показатели. Браузер запоминает выбранную демо-роль в хранилище вкладки. На локальном сервере для демо есть тестовые аккаунты и данные бронирований.</p>
    <p>Не указывай в заявках, чате и вложениях чужие контакты, фото, сведения о здоровье или документы. Для проверки функций достаточно вымышленных примеров.</p>`
    : policy ? `<p class="policy-text">${esc(policy)}</p>` : '<p>Политику обработки персональных данных готовит оператор. Самостоятельная регистрация пока закрыта.</p>';
  return page('Персональные данные', data.demo ? 'Правила для демоверсии' : 'Политика обработки персональных данных',
    `<div class="panel policy-panel">${content}</div>`);
}

function eventForm(id) {
  const event = byId(data.events, id);
  const fields = input('title', 'Название', event?.title) + `<div class="split">${input('date', 'Дата', event?.date, { type:'date' })}
    ${input('time', 'Время', event?.time, { type:'time' })}</div>` +
    input('place', 'Место', event?.place || 'ЦП «Спектр»', { max:180 }) + textarea('description', 'Описание', event?.description) +
    input('speaker', 'Имя спикера', event?.speaker, { ...optional, max:100 }) +
    select('speakerId', 'Или спикер из пользователей', profileOptions(), event?.speakerId, { required:false, placeholder:'Не выбран' }) +
    (data.zones ? select('zone', 'Помещение в расписании', data.zones, event?.zone, { required:false, placeholder:'Без брони зоны' }) +
      input('end', 'Время окончания', event?.end, { type:'time', required:false }) +
      input('capacity', 'Вместимость события', event?.capacity, { type:'number', min:1, required:false }) +
      input('helpCapacity', 'Мест для помощников', event?.helpCapacity, { type:'number', min:1, required:false }) +
      select('scheduleType', 'Тип в расписании', { event:'Открытое событие', training:'Закрытая тренировка' }, event?.scheduleType || 'event') : '') +
    imageUploadField(event?.image) + (!id ? checkbox('news', 'Опубликовать также в новостях') : '');
  form(id ? 'Изменить событие' : 'Новое событие', fields,
    async fd => change('event', { ...await contentFields(fd), id, news:fd.has('news') }, id ? 'Изменения сохранены.' : editable() ? 'Событие опубликовано.' : 'Событие опубликовано. Модераторы получили уведомление.'),
    id ? 'Сохранить' : 'Опубликовать');
}

function taskForm(id) {
  const task = byId(data.tasks, id);
  const archive = task ? `<div class="divider"></div>${button(task.archived ? 'Вернуть из архива' : 'Перенести в архив', 'archiveTask', task.id)}` : '';
  const fields = input('title', 'Название', task?.title) + textarea('summary', 'Краткое описание', task?.summary, true, 280) +
    textarea('description', 'Условия выполнения', task?.description) + select('difficulty', 'Сложность', levels, task?.difficulty || 'easy') +
    numField('points', 'Награда в СК', task?.points) + numField('capacity', 'Количество мест для средних и сложных заданий', task?.capacity || 1) +
    input('awarder', 'Кто начисляет баллы', task?.awarder || 'Команда «Спектра»') + checkbox('once', 'Простое задание выполняется один раз', task?.once);
  form(id ? 'Изменить задание' : 'Новое задание', fields,
    fd => change('task', { ...fromForm(fd), id, once:fd.has('once') }, 'Задание сохранено.'), id ? 'Сохранить' : 'Опубликовать', '', archive);
}

function giftForm(id) {
  const gift = byId(data.gifts, id);
  const archive = gift ? `<div class="divider"></div>${button(gift.archived ? 'Вернуть из архива' : 'Перенести в архив', 'archiveGift', gift.id)}` : '';
  form(id ? 'Изменить награду' : 'Новая награда', input('title', 'Название', gift?.title) +
    textarea('description', 'Описание', gift?.description, true, 3000) + select('category', 'Категория', categories, gift?.category) +
    `<div class="split">${numField('price', 'Стоимость в СК', gift?.price)}${numField('stock', 'Количество', gift?.stock, 0)}</div>` +
    imageField(gift?.image), fd => change('gift', { ...fromForm(fd), id }, 'Награда сохранена.'), id ? 'Сохранить' : 'Опубликовать', '', archive);
}

function newsForm(id) {
  const post = byId(data.news, id);
  form(id ? 'Изменить новость' : 'Новая новость', input('title', 'Заголовок', post?.title) +
    textarea('description', 'Текст новости', post?.description, true, 6000) + imageUploadField(post?.image) +
    input('video', 'HTTPS-ссылка на видеофайл', post?.video, { type:'url', required:false, max:1500 }),
  async fd => change('news', { ...await contentFields(fd), id }, 'Новость сохранена.'), id ? 'Сохранить' : 'Опубликовать');
}

function detailsImage(item) {
  const source = preview ? preview.image(item) : item.image;
  return source ? `<img class="detail-img" src="${esc(source)}" alt="">` : '';
}

function eventDetail(id) {
  const event = byId(data.events, id);
  if (!event) return;
  const info = `<div class="stack">${detailsImage(event)}<div class="pill-row">${pill(prettyDate(event.date) + ' · ' + event.time, roomTone(event.zone))}
    ${event.zone ? roomPill(event.zone) : ''}</div>
    <p>${esc(event.place)}${event.speaker ? ' · Спикер: ' + esc(event.speaker) : ''}</p><p>${esc(event.description)}</p></div>`;
  if (data.me?.role === 'member') {
    form(event.title, select('response', 'Пойдёшь на событие?', responses, event.response),
      fd => change('rsvp', { id, response:fd.get('response') }, 'Ответ сохранён.'), 'Сохранить ответ');
    dialogContent.insertAdjacentHTML('afterbegin', info + '<div class="divider"></div>');
  } else open(event.title, info + (!data.me ? `<div class="divider"></div>${button('Войти, чтобы ответить', 'login')}` : ''));
}

function taskDetail(id) {
  const task = byId(data.tasks, id);
  if (!task) return;
  const booking = data.bookings?.filter(b => b.taskId === id && b.userId === data.me?.id && b.status !== 'expired' &&
    (b.status !== 'done' || !task.code || task.once) && (!b.lockUntil || b.lockUntil > Date.now())).at(-1);
  const rank = requiredRank(task);
  const detail = `<div class="stack">${pill(levels[task.difficulty], difficultyTones[task.difficulty])} <span>+${task.points} СК</span>
    <p>${esc(task.description)}</p><p class="muted">Начисляет баллы · ${esc(task.awarder)}</p>
    ${booking ? `<p>${statuses[booking.status]}${booking.status === 'reserved' ? ' · до ' + timeStamp(booking.expires) : ''}</p>` : rank ? `<p>Доступно с уровня «${rank}».</p>` : ''}</div>`;
  if (data.me?.role === 'member' && !task.archived && task.difficulty !== 'easy' && !rank && !booking && task.available > 0) {
    form(task.title, '', () => change('bookTask', { id }, 'Бронь создана на 24 часа.'), 'Забронировать',
      'Свяжись с командой «Спектра» в течение 24 часов, чтобы подтвердить бронь.');
    dialogContent.insertAdjacentHTML('afterbegin', detail + '<div class="divider"></div>');
  } else open(task.title, detail);
}

function giftDetail(id) {
  const gift = byId(data.gifts, id);
  if (!gift) return;
  const detail = `<div class="stack">${detailsImage(gift)}<p>${esc(gift.description)}</p>
    ${pill(gift.price + ' СК', 'sun')}<p class="muted">${gift.archived || !gift.stock ? 'Награда недоступна' : 'В наличии: ' + gift.stock}</p></div>`;
  if (data.me?.role === 'member' && !gift.archived && gift.stock) {
    if (data.me.balance < gift.price) return open(gift.title, detail + '<p class="muted">На балансе пока недостаточно Спектр-коинов.</p>');
    form(gift.title, '', () => change('redeem', { id }, 'Награда забронирована.'), 'Забронировать',
      'Спектр-коины спишутся с баланса. Забрать награду можно у команды пространства.');
    dialogContent.insertAdjacentHTML('afterbegin', detail + '<div class="divider"></div>');
  } else open(gift.title, detail + (!data.me ? `<div class="divider"></div>${button('Войти', 'login')}` : ''));
}

function newsDetail(id) {
  const post = byId(data.news, id);
  if (!post) return;
  const detail = `<div class="stack">${detailsImage(post)}<p>${esc(post.description)}</p>
    ${post.video ? `<video controls preload="metadata" src="${esc(post.video)}"></video>` : ''}
    ${data.me ? button((post.liked ? 'Убрать реакцию' : 'Нравится') + ' · ' + post.likeCount, 'like', id) : ''}
    <div class="rows">${post.comments.map(c => row(c.name || person(c.author), c.text)).join('')}</div></div>`;
  if (data.me) {
    form(post.title, textarea('text', 'Комментарий', '', true, 1000), async fd => {
      await change('comment', { id, text:fd.get('text') }, 'Комментарий добавлен.', { close:false });
      newsDetail(id);
    }, 'Отправить');
    dialogContent.insertAdjacentHTML('afterbegin', detail + '<div class="divider"></div>');
  } else open(post.title, detail);
}

function reviewRequest(id) {
  const request = byId(data.requests, id);
  if (!request) return;
  const context = `<div class="stack"><p><strong>${esc(person(request.author))}</strong></p><p>${esc(request.description)}</p>
    ${request.organizer ? '<p>Организатор · ' + esc(request.organizer) + '</p><p>Контакт · ' + esc(request.contact) + '</p>' : ''}
    ${request.type !== 'role' ? button('Написать автору', 'direct', request.author) : ''}</div>`;
  form(request.title, select('status', 'Решение', { approved:'Одобрить', rejected:'Отклонить' }),
    fd => change('reviewRequest', { id, status:fd.get('status') }, 'Решение сохранено.'), 'Сохранить решение');
  dialogContent.insertAdjacentHTML('afterbegin', context + '<div class="divider"></div>');
}

function reviewEvent(id) {
  const event = byId(data.inReview, id);
  if (!event) return;
  const published = event.status === 'published';
  form(event.title, select('status', 'Решение', published ? { approved:'Отметить проверенным', rejected:'Снять с публикации' } :
    { approved:'Опубликовать', rejected:'Отклонить' }) + (published ? '' : checkbox('news', 'При публикации добавить в новости')),
    fd => change('reviewEvent', { id, status:fd.get('status'), news:fd.has('news') }, 'Решение сохранено.'), 'Сохранить решение');
  dialogContent.insertAdjacentHTML('afterbegin', `<div class="stack">${detailsImage(event)}<p>${esc(person(event.author))}
    · ${prettyDate(event.date)} · ${esc(event.time)}</p><p>${esc(event.place)}${event.speaker ? ' · ' + esc(event.speaker) : ''}</p>
    <p>${esc(event.description)}</p></div><div class="divider"></div>`);
}

function chatForm(group) {
  const people = profileOptions();
  if (!Object.keys(people).length) return open('Сообщения', empty('Другие пользователи пока не зарегистрированы.'));
  form(group ? 'Новая группа' : 'Написать сообщение',
    (group ? input('title', 'Название группы', '', { max:120 }) : '') +
    select('members', group ? 'Участники группы' : 'Собеседник', people, '', { multiple:group }),
    fd => openChat({ group, title:fd.get('title'), members:fd.getAll('members') }),
    'Открыть чат', group ? 'Чтобы выбрать несколько человек на компьютере, удерживай Ctrl или Command.' : '');
}

async function openChat(body) {
  const chat = await change('chat', body, '');
  selectedChat = chat.id;
  if (route() === 'chats') render();
  else location.hash = 'chats';
}

function profileForm() {
  const me = data.me;
  form('Редактировать профиль', input('first', 'Отображаемое имя или псевдоним', me.first, { max:80 }) +
    input('email', 'Почта для входа', me.email, { type:'email', max:254 }) +
    (isStaff() ? input('title', 'Должность', me.title, { ...optional, max:100 }) +
      textarea('about', 'О рабочих направлениях', me.about, false, 500) : ''),
    fd => change('profile', fromForm(fd), 'Профиль сохранён.'));
}

function settingsForm() {
  const settings = data.me.settings;
  form('Настройки', checkbox('alerts', 'Отмечать новые уведомления', settings.alerts) +
    select('theme', 'Тема', { light:'Светлая', dark:'Тёмная' }, settings.theme),
    fd => change('settings', { alerts:fd.has('alerts'), theme:fd.get('theme') }, 'Настройки сохранены.'),
    'Сохранить', '',
    `<div class="divider"></div>${actions(button('На главный экран', 'install'), button('Выйти', 'logout'),
      data.me.role !== 'owner' ? button('Удалить профиль', 'deleteAccount') : '')}`);
}

function rankDetail() {
  const cfg = data.ranks;
  const me = data.me;
  const requirement = (count, unit, current) => count ? unit + ' · ' + (me?.role === 'member' ? current + ' из ' : '') + count : unit + ' · порог уточняется';
  const content = ['Регистрация и первое посещение события.',
    requirement(cfg.easy, 'Простые задания', me?.counts.easy), requirement(cfg.earned, 'Заработано СК', me?.earned),
    requirement(cfg.medium, 'Средние задания', me?.counts.medium), requirement(cfg.hard, 'Сложные задания', me?.counts.hard),
    'Помочь пяти новичкам достичь ранга «Люминофор»' + (me?.role === 'member' ? ' · ' + (me.mentored?.length || 0) + ' из 5' : '')];
  const colors = ['Белый', 'Красный', 'Оранжево-жёлтый', 'Зелёный', 'Синий', 'Радужный'];
  open('Условия рангов', `<div class="rows rank-guide">${content.map((rule, i) => row(data.rankNames[i],
    colors[i] + ' · ' + rule + (i === 1 ? ' · Открывает средние задания' : i === 2 ? ' · Открывает сложные задания' : ''),
    rankCrystal(i))).join('')}</div>`);
}

function alertDetail() {
  const alerts = data.alerts;
  open('Уведомления', `<div class="stack"><div class="rows">${list(alerts, a => row(a.text, timeStamp(a.createdAt) + (a.read ? '' : ' · Новое'),
    a.zoneBookingId && editable() && byId(data.zoneSchedule, a.zoneBookingId)?.status === 'pending'
      ? button('Рассмотреть заявку', 'reviewZoneBooking', a.zoneBookingId)
      : a.eventId && byId(data.inReview, a.eventId) ? button('Проверить', 'reviewEvent', a.eventId) : ''),
    'Уведомлений пока нет.')}</div>${alerts.some(a => !a.read) ? button('Прочитать все', 'alertsRead') : ''}</div>`);
}

function pointForm(kind) {
  const award = kind === 'award';
  form(award ? 'Начислить Спектр-коины' : 'Назначить штраф',
    select('userId', 'Участник', profileOptions(true)) + (award ? numField('amount', 'Количество СК') : '') +
    textarea('reason', 'Причина', '', true, 300) + (award ? checkbox('attended', 'Отметить посещение пространства') : ''),
    fd => change(kind, { ...fromForm(fd), attended:fd.has('attended') }, award ? 'Баллы начислены.' : 'Штраф назначен.'),
    award ? 'Начислить' : 'Списать 5%', award ? '' : 'Спишется 5% текущего баланса с округлением вниз.');
}

function taskConfirmationFields(task) {
  if (!task) return '';
  if (!task.code) return checkbox('attended', 'Отметить посещение пространства');
  const { rules, code } = task;
  const today = new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
  const events = data.events.filter(item => item.date <= today && (rules.source === 'occasion' ||
    (item.scheduleType === 'training') === (rules.source === 'training')));
  const sources = Object.fromEntries(events.map(item => [item.id, item.title + ' · ' + prettyDate(item.date)]));
  if (rules.source === 'occasion') for (const item of data.confirmedZones || []) {
    if (item.date <= today) sources[item.id] = data.zones[item.zone] + ' · ' + prettyDate(item.date) + ' · ' + item.start;
  }
  return `<p class="muted">${esc(task.description)}</p>` +
    (rules.source ? select('sourceId', 'Подтверждённое посещение', sources) :
      input('occurrence', 'Дата выполнения', today, { type:'date', maxValue:today })) +
    (rules.reference ? input('reference', rules.reference, '', code === 'social' ? { type:'url', max:1000 } : { max:80 }) : '') +
    (code === 'friend' ? select('friendId', 'Приглашённый участник', profileOptions(true)) : '') +
    (code === 'help-event' ? select('variant', 'Объём помощи', { full:'Полная помощь · 50 СК', room:'Подготовка и уборка · 15 СК' }, 'full') : '') +
    (code === 'cleaning' ? input('minutes', 'Длительность уборки в минутах', 60, { type:'number', min:45, maxValue:60 }) +
      checkbox('exceptional', 'Согласованная внеплановая уборка') : '') +
    (code === 'free-visit' ? input('minutes', 'Длительность визита в минутах', 120, { type:'number', min:120, maxValue:1440 }) : '');
}

function completeForm(bookingId) {
  const booking = byId(data.bookings, bookingId);
  const opts = Object.fromEntries(data.tasks.filter(t => !t.archived && !t.rules?.automatic && (!t.code || t.rules.staff || editable()))
    .map(t => [t.id, t.title]));
  form('Отметить выполнение', (booking ? '' : select('userId', 'Участник', profileOptions(true)) + select('taskId', 'Задание', opts)) +
    `<div data-task-confirmation>${taskConfirmationFields(byId(data.tasks, booking?.taskId))}</div>`,
    fd => change('completeTask', { ...fromForm(fd), bookingId:booking?.id,
      userId:booking?.userId || fd.get('userId'), taskId:booking?.taskId || fd.get('taskId'),
      attended:fd.has('attended'), exceptional:fd.has('exceptional') }, 'Выполнение отмечено, баллы начислены.'), 'Начислить',
    booking ? person(booking.userId) : 'Для среднего или сложного задания нужна подтверждённая бронь.');
}

dialogContent.addEventListener('change', event => {
  const fields = dialogContent.querySelector('[data-task-confirmation]');
  if (fields && event.target.name === 'taskId') fields.innerHTML = taskConfirmationFields(byId(data.tasks, event.target.value));
});

function confirm(title, label, description, action, fields, message) {
  form(title, '', () => change(action, fields, message), label, description);
}

async function handleOpen(key, id) {
  switch (key) {
    case 'partnerDetail': return partnerDetail(id);
    case 'partner': return partnerForm(id);
    case 'zoneBooking':
      return form(data.zones[id], input('title', 'Цель брони') +
        input('date', 'Дата', selectedDay, { type:'date' }) +
        `<div class="split">${input('start', 'Начало', '', { type:'time' })}${input('end', 'Окончание', '', { type:'time' })}</div>`,
      fd => change('zoneBooking', { ...fromForm(fd), zone:id }, 'Заявка отправлена.'), 'Подать заявку');
    case 'reviewZoneBooking': {
      const item = byId(data.zoneSchedule, id);
      if (!item || item.status !== 'pending') return toast('Заявка уже обработана.');
      return form(roomLabel(item.zone), select('status', 'Решение', { confirmed:'Подтвердить', rejected:'Отклонить' }),
        fd => change('reviewZoneBooking', { ...fromForm(fd), id }, 'Решение по брони сохранено.'), 'Сохранить решение',
        bookingSummary(item) + (item.title ? ' · ' + item.title : ''));
    }
    case 'cancelZoneBooking':
      return confirm('Отменить бронь', 'Отменить бронь', 'Интервал снова станет доступен.', 'cancelZoneBooking', { id }, 'Бронь отменена.');
    case 'login':
    case 'register': return auth(key);
    case 'retry': return refresh();
    case 'demo':
      await api('demo', { role:id });
      dialog.close();
      await refresh();
      location.hash = id === 'member' ? 'profile' : id === 'owner' ? 'owner' : 'moderation';
      return toast('Открыт демо-аккаунт.');
    case 'logout':
      await api('logout', {});
      dialog.close();
      selectedChat = '';
      data = defaultState;
      location.hash = 'home';
      return refresh();
    case 'event': return eventForm(id);
    case 'eventDetail': return eventDetail(id);
    case 'task': return taskForm(id);
    case 'taskDetail': return taskDetail(id);
    case 'gift': return giftForm(id);
    case 'giftDetail': return giftDetail(id);
    case 'news': return newsForm(id);
    case 'newsDetail': return newsDetail(id);
    case 'like': await change('like', { id }, '', { close:false }); return newsDetail(id);
    case 'profile': return profileForm();
    case 'settings': return settingsForm();
    case 'ranks': return rankDetail();
    case 'burn': return open('Сгорание баллов', `<div class="stack"><p>После 90 дней без начислений баланс уменьшается на 20% каждые 30 дней.
      Через 240 дней без начислений остаток обнуляется.</p><p>31 августа в начале дня по Новосибирску проходит сезонный сброс.</p>
      <p>За нарушение правил пространства команда может списать 5% баланса.</p></div>`);
    case 'alerts': return alertDetail();
    case 'alertsRead': await change('alertsRead', {}, '', { close:false }); return alertDetail();
    case 'idea': return form('Предложить идею', input('title', 'Название идеи') + textarea('description', 'Описание', '', true, 3000) +
      input('organizer', 'Как ты хочешь участвовать', '', optional),
      fd => change('idea', fromForm(fd), 'Идея отправлена команде.'), 'Отправить');
    case 'roleRequest': return form('Заявка в модераторы', textarea('description', 'Почему хочешь стать модератором?', '', true, 3000),
      fd => change('roleRequest', fromForm(fd), 'Заявка отправлена владельцу.'), 'Отправить');
    case 'support':
      if (!data.me) return auth('login');
      return form('Поддержка', input('title', 'Тема') + textarea('description', 'Что произошло?', '', true, 3000),
        fd => change('support', fromForm(fd), 'Обращение отправлено.'), 'Отправить');
    case 'reviewEvent': return reviewEvent(id);
    case 'reviewRequest': return reviewRequest(id);
    case 'archiveGift':
    case 'archiveTask': {
      const type = key === 'archiveGift' ? 'gifts' : 'tasks';
      const item = byId(data[type], id);
      const label = item.archived ? 'Вернуть из архива' : 'Перенести в архив';
      return confirm(item.title, label, '', 'archive', { type, id, archived:!item.archived }, 'Статус изменён.');
    }
    case 'reviewRedemption': {
      const item = byId(data.redemptions, id);
      return form(item.title, select('status', 'Решение', { collected:'Награда выдана', cancelled:'Отменить и вернуть баллы' }),
        fd => change('reviewRedemption', { id, status:fd.get('status') }, 'Решение сохранено.'), 'Сохранить', person(item.userId));
    }
    case 'confirmTask': {
      const booking = byId(data.bookings, id);
      return confirm('Подтвердить бронь', 'Подтвердить', person(booking.userId), 'confirmTask',
        { bookingId:booking.id, userId:booking.userId, taskId:booking.taskId }, 'Бронь подтверждена.');
    }
    case 'award':
    case 'penalty': return pointForm(key);
    case 'completeTask':
    case 'bookingComplete': return completeForm(id);
    case 'role': {
      const user = byId(data.directory, id);
      const roles = { ...roleNames };
      delete roles.owner;
      return form(user.name, select('role', 'Роль', roles, user.role),
        fd => change('role', { id, role:fd.get('role') }, 'Роль сохранена.'));
    }
    case 'rankSettings': return form('Пороги рангов', numField('easy', 'Простые задания для Инфракрасного', data.ranks.easy, 1, false) +
      numField('earned', 'Заработано СК для Люминофора', data.ranks.earned, 1, false) +
      numField('medium', 'Средние задания для Лазера', data.ranks.medium, 1, false) +
      numField('hard', 'Сложные задания для Ультрафиолета', data.ranks.hard, 1, false),
      fd => change('rankSettings', fromForm(fd), 'Пороги сохранены.'), 'Сохранить', 'Оставь поле пустым, если порог ещё обсуждается.');
    case 'transfer': return form('Передать управление',
      select('id', 'Новый владелец', Object.fromEntries(data.directory.filter(u => u.role === 'moderator').map(u => [u.id, u.name]))) +
      checkbox('confirm', 'Подтверждаю передачу управления'),
      fd => {
        if (!fd.has('confirm')) throw new Error('Подтверди передачу управления.');
        return change('transfer', { id:fd.get('id') }, 'Управление передано.');
      }, 'Передать', 'После передачи твоя роль изменится на «Модератор».');
    case 'mentor': return form('Зачесть наставничество', select('userId', 'Наставник', profileOptions(true)) +
      select('menteeId', 'Подопечный', profileOptions(true)), fd => change('mentor', fromForm(fd), 'Наставничество зачтено.'));
    case 'chat': return chatForm(false);
    case 'group': return chatForm(true);
    case 'direct': return openChat({ group:false, members:[id] });
    case 'chatChoose':
      selectedChat = id;
      render();
      document.querySelector('#message-form textarea')?.focus({ preventScroll:true });
      return;
    case 'deleteAccount': return form('Удалить профиль', input('confirm', 'Введи слово «Удалить»'),
      async fd => {
        await change('deleteAccount', fromForm(fd), 'Профиль удалён.');
        location.hash = 'home';
      }, 'Удалить профиль', 'Аккаунт, баллы и личные результаты будут удалены без восстановления.');
    case 'install':
      if (installPrompt) {
        await installPrompt.prompt();
        installPrompt = null;
        return;
      }
      return open('На главный экран', '<p>Открой меню браузера и выбери «Установить приложение» или «На экран Домой».</p>');
  }
}

document.querySelector('#close-dialog').addEventListener('click', () => dialog.close());
dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
dialog.addEventListener('close', () => {
  if (dialog.open) return;
  submitHandler = null;
  dialogContent.querySelectorAll('video').forEach(player => {
    player.pause();
    player.removeAttribute('src');
    player.load();
  });
});

document.addEventListener('click', async event => {
  const trigger = event.target.closest('[data-open]');
  const filter = event.target.closest('[data-filter]');
  if (trigger) {
    try {
      await handleOpen(trigger.dataset.open, trigger.dataset.id || '');
    } catch (error) {
      toast(error.message);
    }
  }
  if (filter) {
    const { filter: group, value } = filter.dataset;
    if (group === 'difficulty') difficultyFilter = value;
    if (group === 'market') marketFilter = value;
    if (group === 'calendar') calendarMode = value;
    if (group === 'day') selectedDay = selectedDay === value ? '' : value;
    render();
  }
});

main.addEventListener('change', event => {
  if (event.target.id !== 'month') return;
  if (!/^\d{4}-\d{2}$/.test(event.target.value)) {
    event.target.value = month;
    return;
  }
  month = event.target.value;
  selectedDay = '';
  render();
});

main.addEventListener('toggle', event => {
  const demo = event.target;
  if (!demo.matches?.('.prism-demo')) return;
  demoPrismLevel = demo.open ? Number(demo.querySelector('input').value) : null;
  const levels = demoPrismLevel === null ? seasonScales.map(scale =>
    Math.min(1, (data.progress?.[scale.key] ?? 0) / scale.target)) : Array(3).fill(demoPrismLevel / 100);
  livingPrism?.setLevels(levels.join(','));
}, true);

main.addEventListener('input', event => {
  if (event.target.id !== 'prism-demo-level') return;
  demoPrismLevel = Number(event.target.value);
  event.target.closest('.prism-demo').querySelector('output').value = demoPrismLevel + '%';
  livingPrism?.setLevels(Array(3).fill(demoPrismLevel / 100).join(','));
});

main.addEventListener('focusout', () => {
  setTimeout(() => { if (!main.contains(document.activeElement)) render(); }, 0);
});

function fileData(file) {
  if (!file?.size) return Promise.resolve('');
  if (file.size > 6 * 1024 * 1024) return Promise.reject(new Error('Файл весит больше 6 МБ.'));
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Файл не удалось прочитать.'));
    reader.readAsDataURL(file);
  });
}

document.addEventListener('submit', async event => {
  const form = event.target;
  if (!['dialog-form', 'message-form'].includes(form.id)) return;
  event.preventDefault();
  const fd = new FormData(form);
  const errorLine = form.querySelector('.form-error');
  const submit = form.querySelector('[type=submit]');
  if (submit.disabled) return;
  submit.disabled = true;
  errorLine.textContent = '';
  try {
    if (form.id === 'dialog-form') await submitHandler?.(fd);
    else {
      await change('message', { id:selectedChat, text:fd.get('text'), media:await fileData(fd.get('file')) }, '', { close:false });
      form.reset();
      document.querySelector('#message-form textarea')?.focus({ preventScroll:true });
    }
  } catch (error) {
    errorLine.textContent = error.message;
  } finally {
    submit.disabled = false;
  }
});

window.addEventListener('hashchange', () => {
  if (location.hash === '#main') {
    main.focus();
    return;
  }
  if (dialog.open) dialog.close();
  render({ route:true });
  window.scrollTo(0, 0);
  main.focus({ preventScroll:true });
  if (!staticDemo && data.revision !== -1) void sync();
});
if (!staticDemo) {
  window.addEventListener('online', () => { void refresh(true); });
  document.addEventListener('visibilitychange', () => { void sync(); });
  window.addEventListener('beforeinstallprompt', event => { event.preventDefault(); installPrompt = event; });
  setInterval(() => { void sync(); }, 5000);
}
render();
void refresh();

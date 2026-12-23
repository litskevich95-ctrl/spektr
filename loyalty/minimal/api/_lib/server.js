'use strict';

const { createServer } = require('node:http');
const { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } = require('node:crypto');
const { promisify } = require('node:util');
const { mkdirSync, readFileSync, readdirSync } = require('node:fs');
const { resolve, dirname, extname } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const catalog = require('./task-catalog');

const hashPassword = promisify(scrypt);
const roles = { member: 'Участник', specialist: 'Специалист', moderator: 'Модератор', owner: 'Владелец' };
const partnerDefaults = ['perseya','chara','rhythm','voice'].map(id=>({id}));
const editors = ['moderator', 'owner'];
const staff = ['specialist', ...editors];
const ranks = ['Искра', 'Инфракрасный', 'Люминофор', 'Лазер', 'Ультрафиолет', 'Спектр'];
const taskAccess = { medium: { rank: 1, cap: 5 }, hard: { rank: 2, cap: 3 } };
const rankDefaults = { easy: 10, earned: 600, medium: 10, hard: 10 };
const zones = {
  lilac: 'Бело-сиреневый зал (верхний танцевально-спортивный)',
  red: 'Красный зал (нижний танцевально-спортивный)',
  yellow: 'Жёлтая комната (коворкинг)',
  green: 'Зелёная комната (релакс)',
};
const difficulties = ['easy', 'medium', 'hard'];
const categories = ['merch', 'perk', 'partner'];
const reactions = ['yes', 'maybe', 'cannot', 'not-interested'];
const day = 86400000;
const policyFile = process.env.SPEKTR_PRIVACY_POLICY_FILE;
const consentFile = process.env.SPEKTR_PRIVACY_CONSENT_FILE;
const policyText = policyFile ? readFileSync(resolve(policyFile), 'utf8').trim() : '';
const consentText = consentFile ? readFileSync(resolve(consentFile), 'utf8').trim() : '';
const trial = process.env.SPEKTR_TRIAL_REGISTRATION === '1';
const trialConsent = 'Я согласен на обработку псевдонима, логина, хеша пароля и действий в программе для работы кабинета и учёта баллов. Согласие можно отозвать по адресу litskevich95@gmail.com. Используйте вымышленные сведения.';
function checkTrialAddress(address, assert) {
  if (trial) assert(/^[a-zа-яё0-9_-]{3,32}$/u.test(address), 'Логин должен содержать от 3 до 32 букв, цифр, дефисов или подчёркиваний.');
}
const registration = trial ? {policy:'', consent:trialConsent, version:createHash('sha256').update(trialConsent).digest('hex')} : policyText && consentText ? {
  policy: policyText, consent: consentText,
  version: createHash('sha256').update(JSON.stringify([policyText, consentText])).digest('hex'),
} : null;
function createApp(snapshot) {
const file = snapshot ? ':memory:' : resolve(process.env.SPEKTR_DB || 'data/spektr.sqlite');
if (!snapshot) mkdirSync(dirname(file), { recursive: true });
const db = new DatabaseSync(file);
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 5000;
  CREATE TABLE IF NOT EXISTS records (
    type TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL,
    PRIMARY KEY(type,id)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS accounts (
    id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, password TEXT NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY, account TEXT NOT NULL, expires INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS media (id TEXT PRIMARY KEY, mime TEXT NOT NULL, content BLOB NOT NULL) STRICT;
  CREATE TABLE IF NOT EXISTS mutations (actor TEXT NOT NULL, key TEXT NOT NULL, result TEXT NOT NULL, created INTEGER NOT NULL,
    PRIMARY KEY(actor,key)) STRICT;
  CREATE TABLE IF NOT EXISTS revision (value INTEGER NOT NULL) STRICT;
  INSERT INTO revision SELECT 0 WHERE NOT EXISTS (SELECT 1 FROM revision);
`);
const tables = ['records','accounts','sessions','media','mutations','revision'];
if (snapshot) for(const table of tables) {
  if (!snapshot[table]) continue;
  db.exec('DELETE FROM '+table);
  for(const row of snapshot[table]){
    if(table==='media') row[2]=Buffer.from(row[2],'base64');
    db.prepare('INSERT INTO '+table+' VALUES('+row.map(()=>'?').join(',')+')').run(...row);
  }
}
function dump(){
  return Object.fromEntries(tables.map(table=>{
    const stmt=db.prepare('SELECT * FROM '+table);
    stmt.setReturnArrays(true);
    const rows=stmt.all();
    if(table==='media') for(const row of rows) row[2]=Buffer.from(row[2]).toString('base64');
    return [table,rows];
  }));
}
const query = {
  get: db.prepare('SELECT data FROM records WHERE type=? AND id=?'),
  all: db.prepare('SELECT data FROM records WHERE type=?'),
  put: db.prepare('INSERT OR REPLACE INTO records VALUES(?,?,?)'),
  delete: db.prepare('DELETE FROM records WHERE type=? AND id=?'),
  revision: db.prepare('SELECT value FROM revision'),
  bump: db.prepare('UPDATE revision SET value=value+1'),
};
const get = (type, id) => JSON.parse(query.get.get(type, String(id))?.data || 'null');
const all = type => query.all.all(type).map(row => JSON.parse(row.data));
const put = (type, entry) => {
  query.put.run(type, entry.id, JSON.stringify(entry));
  return entry;
};
const now = () => new Date().toISOString();
const make = fields => ({ id: randomUUID(), createdAt: now(), ...fields });
const revision = () => query.revision.get().value;

class InputError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function assert(valid, message, status = 400) {
  if (!valid) throw new InputError(status, message);
}

function access(user, allowed) {
  assert(user, 'Войдите в аккаунт.', 401);
  assert(allowed.includes(user.role), 'У вашей роли нет доступа к этому действию.', 403);
}

function tx(action) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const value = action();
    query.bump.run();
    db.exec('COMMIT');
    return value;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function field(value, label, limit = 160, required = true) {
  const cleaned = typeof value === 'string' ? value.trim() : '';
  assert((!required || cleaned) && cleaned.length <= limit, `Проверьте поле «${label}».`);
  return cleaned;
}

function number(value, label, min = 1, max = 100000) {
  const parsed = Number(value);
  assert(Number.isSafeInteger(parsed) && parsed >= min && parsed <= max, `Проверьте поле «${label}».`);
  return parsed;
}

function choice(value, options, label) {
  assert(options.includes(value), `Выберите значение в поле «${label}».`);
  return value;
}

function find(type, id) {
  const entry = get(type, id);
  assert(entry, 'Запись не найдена.', 404);
  return entry;
}

function link(value) {
  const text = field(value, 'Ссылка на изображение', 1500, false);
  if (text) {
    try {
      if (new URL(text).protocol !== 'https:') throw new Error();
    } catch {
      throw new InputError(400, 'Укажите полную HTTPS-ссылку.');
    }
  }
  return text;
}

function date(value) {
  assert(typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value), 'Укажите дату.');
  const parsed = new Date(value);
  assert(!Number.isNaN(+parsed) && parsed.toISOString().slice(0, 10) === value, 'Укажите действительную дату.');
  return value;
}

function email(value) {
  const address = field(value, 'Почта', 254).toLowerCase();
  assert(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address), 'Проверьте адрес почты.');
  return address;
}

function newProfile({ first, last, role }) {
  return make({ first, last, role, rank: -1, about: '', phone: '', birthday: '', photo: '', title: '',
    balance: 0, earned: 0, counts: { easy: 0, medium: 0, hard: 0 }, lastActive: now(),
    settings: { alerts: true, email: false, theme: 'light' } });
}

async function passwordRecord(password) {
  const salt = randomBytes(16).toString('hex');
  return salt + ':' + (await hashPassword(password, salt, 64)).toString('hex');
}

async function checkPassword(password, record) {
  const [salt, digest] = (record || '00000000000000000000000000000000:' + '0'.repeat(128)).split(':');
  return timingSafeEqual(await hashPassword(password, salt, 64), Buffer.from(digest, 'hex'));
}

function session(req) {
  const token = (req.headers.cookie || '').match(/(?:^|; )spektr_session=([a-f0-9]{64})(?:;|$)/)?.[1];
  return token && createHash('sha256').update(token).digest('hex');
}

function current(req) {
  const token = session(req);
  if (!token) return null;
  const row = db.prepare('SELECT accounts.email, sessions.account FROM sessions JOIN accounts ON accounts.id=sessions.account WHERE token=? AND expires>?').get(token, Date.now());
  if (!row) return null;
  const profile = get('users', row.account);
  return profile && { ...profile, email: row.email };
}

function cookie(req, token, age) {
  const secure = req.socket.encrypted || process.env.SPEKTR_HTTPS === '1' ? '; Secure' : '';
  return `spektr_session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${secure}`;
}

function signIn(req, res, id) {
  const raw = randomBytes(32).toString('hex');
  const token = createHash('sha256').update(raw).digest('hex');
  const oldToken = session(req);
  if (oldToken) db.prepare('DELETE FROM sessions WHERE token=?').run(oldToken);
  db.prepare('DELETE FROM sessions WHERE expires<=?').run(Date.now());
  db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(token, id, Date.now() + 14 * day);
  res.setHeader('Set-Cookie', cookie(req, raw, 14 * 86400));
}

function publicUser(user) {
  return { id: user.id, name: [user.first, user.last].filter(Boolean).join(' '), role: user.role,
    photo: user.photo, title: user.title, rank: user.role === 'member' ? user.rank : 5 };
}

function notify(to, text, links = {}) {
  if (to) put('alerts', make({ to, text, ...links, read: false }));
}

function announce(text, except) {
  for (const user of all('users')) if (user.id !== except) notify(user.id, text);
}

function rankFor(user) {
  const config = { ...rankDefaults, ...get('config', 'ranks') };
  let rank = user.attended ? Math.max(0, user.rank) : user.rank;
  if (user.attended && config.easy && user.counts.easy >= config.easy) rank = Math.max(rank, 1);
  if (rank >= 1 && config.earned && user.earned >= config.earned) rank = Math.max(rank, 2);
  if (rank >= 2 && config.medium && user.counts.medium >= config.medium) rank = Math.max(rank, 3);
  if (rank >= 3 && config.hard && user.counts.hard >= config.hard) rank = Math.max(rank, 4);
  if (rank >= 4 && (user.mentored || []).length >= 5) rank = 5;
  return rank;
}

function adjust(user, amount, reason, kind, actor, options = {}) {
  assert(user.role === 'member', 'Баланс доступен только участникам.');
  assert(user.balance + amount >= 0, 'Недостаточно Спектр-коинов.', 409);
  const previousRank = user.rank;
  user.balance += amount;
  if (amount > 0) {
    user.earned += amount;
    user.lastActive = options.at || now();
    user.burnPeriods = 0;
    user.season = seasonAt(Date.parse(user.lastActive));
  }
  if (options.difficulty) user.counts[options.difficulty] += 1;
  if (options.attended) user.attended = true;
  user.rank = rankFor(user);
  if (previousRank < 2 && user.rank >= 2 && !user.luminophoreAt) user.luminophoreAt = options.at || now();
  put('users', user);
  put('ledger', make({ userId: user.id, amount, reason, kind, actor, createdAt: options.at || now() }));
  notify(user.id, reason + ' · ' + (amount > 0 ? '+' : '') + amount + ' СК');
}

function seasonAt(timestamp) {
  const local = new Date(timestamp + 7 * 3600000);
  const year = local.getUTCFullYear();
  const reset = Date.UTC(year, 7, 31) - 7 * 3600000;
  return timestamp >= reset ? year : year - 1;
}

function neededBurn(user, timestamp) {
  const idle = timestamp - Date.parse(user.lastActive);
  return idle >= 240 * day ? 6 : idle >= 90 * day ? Math.min(5, 1 + Math.floor((idle - 90 * day) / (30 * day))) : 0;
}

function upkeep() {
  const at = Date.now();
  const season = seasonAt(at);
  const users = all('users').filter(u => u.role === 'member' && u.balance > 0);
  const bookings = all('bookings');
  const expired = bookings.filter(b => (b.status === 'reserved' && b.expires <= at) ||
    (b.status === 'confirmed' && b.finishBy && b.finishBy <= at));
  const reset = users.filter(u => seasonAt(Date.parse(u.createdAt)) < season && u.season !== season);
  const resetIds = new Set(reset.map(user => user.id));
  const fading = users.filter(u => neededBurn(u, at) > (u.burnPeriods || 0));
  const nextReset = Date.UTC(season + 1, 7, 31) - 7 * 3600000;
  const reminders = users.filter(u => nextReset - at <= 30 * day && u.resetReminder !== season + 1);
  const today = localDate(at);
  const holiday = ['02-27', '12-31'].includes(today.slice(5)) ? get('tasks', 'catalog-holiday') : null;
  const holidayRecipients = holiday && !holiday.archived ? all('users').filter(user => user.role === 'member' &&
    !bookings.some(item => item.taskId === holiday.id && item.userId === user.id && item.occurrence === today)) : [];
  if (!expired.length && !reset.length && !fading.length && !reminders.length && !holidayRecipients.length) return;
  tx(() => {
    for (const booking of expired) put('bookings', { ...booking, status: 'expired' });
    for (const candidate of fading) {
      const user = get('users', candidate.id);
      const firstReset = Date.UTC((user.season ?? seasonAt(Date.parse(user.createdAt))) + 1, 7, 31) - 7 * 3600000;
      const due = neededBurn(user, resetIds.has(user.id) ? firstReset - 1 : at);
      for (let bucket = (user.burnPeriods || 0) + 1; bucket <= due && user.balance > 0; bucket++) {
        user.burnPeriods = bucket;
        const amount = bucket === 6 ? user.balance : Math.max(1, Math.floor(user.balance / 5));
        adjust(user, -amount, 'Угасание света', 'burn', null);
      }
    }
    for (const candidate of reset) {
      const user = get('users', candidate.id);
      user.season = season;
      user.coals = (user.coals || 0) + Math.floor(user.balance / 100);
      if (user.balance) adjust(user, -user.balance, 'Сезонный сброс', 'season', null);
      else put('users', user);
    }
    for (const candidate of reminders) {
      const user = get('users', candidate.id);
      if (!user.balance) continue;
      put('users', { ...user, resetReminder: season + 1 });
      notify(user.id, '31 августа сезонный сброс. Сейчас у тебя ' + user.balance + ' СК. За каждые 100 СК начислится 1 уголёк.');
    }
    for (const candidate of holidayRecipients)
      finishTask(holiday, get('users', candidate.id), holiday.points, null, null, { occurrence: today });
  });
}

function activeBooking(booking) {
  return ['reserved', 'confirmed', 'done'].includes(booking.status);
}

function localDate(timestamp = Date.now()) {
  return new Date(timestamp + 7 * 3600000).toISOString().slice(0, 10);
}

function monthsAfter(value, months) {
  const [year, month, dayOfMonth] = value.split('-').map(Number);
  const last = new Date(Date.UTC(year, month + months, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 + months, Math.min(last, dayOfMonth))).toISOString().slice(0, 10);
}

function finishTask(task, target, award, actor, booking, facts = {}) {
  const completed = put('bookings', { ...(booking || make({ taskId: task.id, userId: target.id })),
    ...facts, status: 'done', completedAt: now() });
  adjust(target, award, task.title, 'task', actor, { difficulty: task.difficulty, attended: facts.attended });
  return completed;
}

function taskFacts(task, target, actor, body) {
  const { rules, code } = task;
  assert(!rules.automatic, 'Баллы за это задание начисляются системой.', 409);
  assert(rules.staff || editors.includes(actor.role), 'Задание подтверждает модератор или владелец.', 403);
  const today = localDate();
  const records = all('bookings').filter(item => item.status === 'done' && item.taskId === task.id);
  const source = rules.source && (get('events', body.sourceId) ||
    (rules.source === 'occasion' && get('zoneBookings', body.sourceId)));
  if (rules.source) {
    assert(source && ['published', 'confirmed'].includes(source.status), 'Выберите опубликованное событие или подтверждённую бронь.', 409);
    if (rules.source === 'event') assert(source.scheduleType !== 'training', 'Нужно открытое событие.');
    if (rules.source === 'training') assert(source.scheduleType === 'training', 'Выберите тренировку.');
    if (source.status === 'confirmed') assert(clockMinutes(source.end) - clockMinutes(source.start) >= 120,
      'Для этого задания нужна бронь от двух часов.');
    if (code === 'own-event') assert(source.end && clockMinutes(source.end) - clockMinutes(source.time) >= 60,
      'Для зачёта своего события укажите длительность от одного часа.');
  }
  const occurrence = source?.date || date(body.occurrence);
  const elapsed = (Date.parse(today) - Date.parse(occurrence)) / day;
  const localStart = localDate(Date.parse(target.createdAt));
  assert(occurrence >= localStart && elapsed >= 0, 'Укажите дату после регистрации и не позднее сегодняшней.');
  if (rules.days !== undefined) assert(elapsed <= rules.days, 'Срок подтверждения прошёл.', 409);
  let reference = source?.id || occurrence;
  let invited;
  if (rules.reference) {
    const raw = field(body.reference, rules.reference, code === 'social' ? 1000 : 80);
    if (code === 'social') {
      let url;
      try { url = new URL(raw); } catch { throw new InputError(400, 'Укажите HTTPS-ссылку на публикацию.'); }
      assert(url.protocol === 'https:' && !url.username && !url.password, 'Укажите HTTPS-ссылку на публикацию.');
      reference = url.origin + url.pathname.replace(/\/$/, '') + url.search;
    } else reference = raw.normalize('NFKC').toLowerCase();
    reference = createHash('sha256').update(reference).digest('hex');
  }
  const mine = records.filter(item => item.userId === target.id);
  if (rules.once) assert(!mine.length, 'Бонус уже был начислен.', 409);
  if (code === 'friend') {
    const friend = onlyMember(body.friendId);
    assert(friend.id !== target.id && localDate(Date.parse(friend.createdAt)) <= occurrence,
      'Выберите другого участника, зарегистрированного к дате визита.');
    assert(!mine.some(item => item.occurrence === occurrence && item.sourceId !== source.id), 'За день учитывается один визит с друзьями.', 409);
    reference = createHash('sha256').update(source.id + ':' + friend.id).digest('hex');
    if (source.capacity) assert(records.filter(item => item.sourceId === source.id).length < source.capacity,
      'Свободных мест для гостей больше нет.', 409);
    invited = friend;
  }
  assert(!(rules.globalOnce || code === 'friend' || code === 'own-event' || code === 'social' ? records : mine)
    .some(item => item.reference === reference && !rules.cooldownMonths), 'Это выполнение уже засчитано.', 409);
  if (rules.cooldownMonths) assert(!records.some(item => item.reference === reference &&
    (item.occurrence <= occurrence ? monthsAfter(item.occurrence, rules.cooldownMonths) > occurrence :
      monthsAfter(occurrence, rules.cooldownMonths) > item.occurrence)), 'Период до повторного выполнения ещё не прошёл.', 409);
  if (rules.interval) assert(!mine.some(item => Math.abs(Date.parse(item.occurrence) - Date.parse(occurrence)) < rules.interval * day),
    'Между публикациями должно пройти минимум семь дней.', 409);
  const sameMonth = item => item.occurrence?.slice(0, 7) === occurrence.slice(0, 7);
  if (rules.perMember && code !== 'cleaning') assert(mine.filter(sameMonth).length < rules.perMember, 'Личный месячный лимит исчерпан.', 409);
  if (rules.total) assert(records.filter(sameMonth).length < rules.total, 'Месячный лимит пространства исчерпан.', 409);
  if (code === 'help-event') assert(records.filter(item => item.sourceId === source.id).length < (source.helpCapacity || task.capacity),
    'Квота помощников для этого события исчерпана.', 409);
  if (code === 'cleaning') {
    const minutes = number(body.minutes, 'Длительность уборки', 45, 60);
    assert(body.exceptional === true || (minutes === 60 && new Date(occurrence + 'T12:00Z').getUTCDay() === 0),
      'Плановая уборка длится час и проводится в воскресенье.');
    const priorMinutes = mine.filter(sameMonth).reduce((sum, item) => sum + item.minutes, 0);
    assert(priorMinutes + minutes <= 360, 'Месячный лимит уборки — шесть часов.', 409);
  }
  if (code === 'free-visit') number(body.minutes, 'Длительность свободного посещения', 120, 1440);
  if (['visit-event', 'free-visit'].includes(code)) {
    const other = code === 'visit-event' ? 'free-visit' : 'visit-event';
    assert(!all('bookings').some(item => item.taskId === 'catalog-' + other &&
      item.userId === target.id && item.occurrence === occurrence && item.status === 'done'),
    'На этот день уже подтверждён другой вид посещения.', 409);
  }
  return { invited, facts: { occurrence, reference, sourceId: source?.id, minutes: code === 'cleaning' ? Number(body.minutes) : undefined,
    attended: ['visit-event', 'training', 'free-visit'].includes(code) } };
}

function confirmInvitedVisit(friend, sourceId, occurrence, actor) {
  const source = get('events', sourceId);
  const code = source ? source.scheduleType === 'training' ? 'training' : 'visit-event' : 'free-visit';
  const task = get('tasks', 'catalog-' + code);
  if (task.archived) return;
  const done = all('bookings').filter(item => item.userId === friend.id && item.occurrence === occurrence && item.status === 'done');
  if (done.some(item => item.taskId === task.id && (code === 'free-visit' || item.sourceId === sourceId))) return;
  if (code !== 'training' && done.some(item => item.taskId === 'catalog-' + (code === 'free-visit' ? 'visit-event' : 'free-visit'))) return;
  finishTask(task, friend, task.points, actor.id, null, { occurrence, sourceId, reference: source?.id || occurrence, attended: true });
}

function clockMinutes(value) {
  const [hours, minutes] = value.split(':').map(Number);
  return hours * 60 + minutes;
}

function available(task, bookings = all('bookings')) {
  return task.difficulty === 'easy' ? null : Math.max(0, task.capacity -
    bookings.filter(b => b.taskId === task.id && activeBooking(b) && (!task.code || b.status !== 'done')).length);
}

function publishEvent(event, actor, news) {
  if (event.zone) assertZoneFree(event, event.id);
  const published = put('events', { ...event, status: 'published' });
  for (const person of all('users')) {
    if (person.id === actor) continue;
    if (event.staffReview === 'pending' && editors.includes(person.role))
      notify(person.id, 'Опубликовано специалистом · ' + event.title, { eventId: event.id });
    else notify(person.id, 'Новое мероприятие · ' + event.title);
  }
  if (news) put('news', make({ author: actor, title: event.title, description: event.description,
    image: event.image, video: '', eventId: event.id, likes: [], comments: [] }));
  return published;
}

function occupiedZones() {
  return [
    ...all('zoneBookings').filter(item => ['pending', 'confirmed'].includes(item.status)),
    ...all('events').filter(item => item.status === 'published' && item.zone)
      .map(item => ({ ...item, start: item.time, type: item.scheduleType || 'event' })),
  ];
}

function assertZoneFree(item, ignoredId) {
  const start = item.start || item.time;
  assert(!occupiedZones().some(other => other.id !== ignoredId && other.zone === item.zone &&
    other.date === item.date && other.start < item.end && other.end > start),
  'На это время зона уже занята.', 409);
}

function seasonProgress(bookings, ledger, members, viewer) {
  const season = seasonAt(Date.now());
  const thisSeason = value => Boolean(value) && seasonAt(Date.parse(value)) === season;
  const earned = new Map(members.map(person => [person.id, 0]));
  for (const item of ledger) {
    if (earned.has(item.userId) && item.amount > 0 && item.kind !== 'refund' && thisSeason(item.createdAt))
      earned.set(item.userId, earned.get(item.userId) + item.amount);
  }
  const ranking = viewer ? members.map(person => ({
    name: person.first,
    points: earned.get(person.id),
    rank: person.rank,
    own: person.id === viewer.id,
  })).sort((a, b) => b.points - a.points || a.name.localeCompare(b.name, 'ru'))
    .map((entry, index) => !entry.own ? { ...entry, name: 'Участник ' + (index + 1) } : entry) : null;
  return {
    season,
    brightness: [...earned.values()].reduce((sum, points) => sum + points, 0),
    impulse: bookings.filter(item => earned.has(item.userId) && item.status === 'done' && thisSeason(item.completedAt)).length,
    constellation: members.filter(person => thisSeason(person.luminophoreAt)).length,
    ranking,
  };
}

function state(user) {
  const events = all('events');
  const news = all('news');
  const bookings = all('bookings');
  const tasks = all('tasks').sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity));
  const gifts = all('gifts');
  const ledger = all('ledger');
  const allUsers = all('users');
  const members = allUsers.filter(person => person.role === 'member');
  const isEditor = user && editors.includes(user.role);
  const visibleEvents = events.filter(e => e.status === 'published').map(({ rsvp, ...e }) => ({
    ...e, response: rsvp?.[user?.id], attending: Object.values(rsvp || {}).filter(r => r === 'yes').length,
  }));
  const safeNews = news.filter(post => !post.eventId || events.some(event =>
    event.id === post.eventId && event.status === 'published'))
    .map(({ likes, ...post }) => ({ ...post, likeCount: likes.length, liked: likes.includes(user?.id) }));
  const result = { revision: revision(), me: user, events: visibleEvents, news: safeNews,
    partners: partnerDefaults.map(item => ({ ...item, ...get('partners', item.id) })),
    privacy: { policy: registration?.policy || '', consentVersion: registration?.version || '', consent: registration?.consent || '' },
    tasks: [], gifts: [], ranks: { ...rankDefaults, ...get('config', 'ranks') }, rankNames: ranks, taskAccess, zones,
    progress: seasonProgress(bookings, ledger, members, user),
    zoneSchedule: occupiedZones().map(item => ({
      id: item.id, zone: item.zone, date: item.date, start: item.start, end: item.end,
      type: item.type || 'booking', status: item.status,
      own: Boolean(user && item.author === user.id),
      title: item.type === 'event' || item.type === 'training' || isEditor || item.author === user?.id ? item.title : '',
    })),
    myZoneBookings: user ? all('zoneBookings').filter(item => item.author === user.id) : [],
  };
  if (!user) return { ...result, tasks: tasks.filter(t => !t.archived).map(t => ({ ...t, available: available(t, bookings) })),
    gifts: gifts.filter(g => !g.archived) };
  const requests = all('requests');
  const messages = all('messages');
  result.people = allUsers.map(publicUser);
  const ownTasks = new Set(bookings.filter(b => b.userId === user.id && activeBooking(b)).map(b => b.taskId));
  result.tasks = tasks.map(t => ({ ...t, available: available(t, bookings) })).filter(t =>
    isEditor || ownTasks.has(t.id) || (!t.archived && (t.code || t.available !== 0)));
  result.gifts = gifts.filter(g => !g.archived || isEditor);
  result.bookings = bookings.filter(b => isEditor || b.userId === user.id);
  result.redemptions = all('redemptions').filter(r => isEditor || r.userId === user.id);
  result.requests = requests.filter(r => r.author === user.id ||
    (r.type === 'role' ? user.role === 'owner' : isEditor));
  result.inReview = events.filter(e => (e.status !== 'published' || e.staffReview === 'pending') &&
    (isEditor || e.author === user.id));
  result.alerts = all('alerts').filter(a => a.to === user.id).reverse().slice(0, 100);
  result.ledger = ledger.filter(l => l.userId === user.id).reverse().slice(0, 100);
  result.chats = all('chats').filter(c => c.members.includes(user.id)).map(c => ({
    ...c, messages: messages.filter(m => m.chatId === c.id).slice(-100).map(({ media, ...m }) => ({ ...m, media })),
  }));
  if (staff.includes(user.role)) {
    result.confirmedZones = all('zoneBookings').filter(item => item.status === 'confirmed')
      .map(({ id, zone, date, start, end }) => ({ id, zone, date, start, end }));
    const year = new Date(Date.now() + 7 * 3600000).getUTCFullYear();
    result.stats = {
      people: members.length, beginners: members.filter(u => u.rank < 0).length,
      ranks: ranks.map((_, i) => members.filter(u => u.rank === i).length),
      earned: ledger.filter(l => l.amount > 0 && l.kind !== 'refund' && new Date(Date.parse(l.createdAt) + 7 * 3600000).getUTCFullYear() === year)
        .reduce((sum, l) => sum + l.amount, 0),
      tasks: difficulties.map(d => members.reduce((sum, u) => sum + u.counts[d], 0)),
    };
  }
  if (user.role === 'owner') result.directory = allUsers.map(u => ({
    ...publicUser(u), balance: u.balance, earned: u.earned, counts: u.counts,
  }));
  return result;
}

function json(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(value));
}

async function readJson(req) {
  assert(/^application\/json(?:;|$)/i.test(req.headers['content-type'] || ''), 'Ожидается JSON.', 415);
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    assert(size <= (req.headers['x-partner-upload'] === '1' ? 17 : 9) * 1024 * 1024, 'Вложение слишком большое.', 413);
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString());
    assert(value && !Array.isArray(value) && typeof value === 'object', 'Некорректные данные.');
    return value;
  } catch {
    throw new InputError(400, 'Некорректные данные.');
  }
}

const attempts = new Map();
function rateLimit(req) {
  const key = req.socket.remoteAddress;
  const since = Date.now() - 600000;
  for (const [address, value] of attempts) if (value.at < since) attempts.delete(address);
  const attempt = attempts.get(key) || { at: Date.now(), count: 0 };
  assert(attempt.count < 35, 'Слишком много попыток. Попробуйте через 10 минут.', 429);
  attempt.count += 1;
  attempts.set(key, attempt);
}

const addAccount = db.prepare('INSERT INTO accounts VALUES(?,?,?)');
const accountByEmail = db.prepare('SELECT * FROM accounts WHERE email=?');

async function setup() {
  if (catalog.some(item => !get('tasks', 'catalog-' + item.code))) tx(() => {
    for (const item of catalog) {
      const id = 'catalog-' + item.code;
      if (get('tasks', id)) continue;
      const summary = item.description.split('. ')[0].replace(/\.$/, '') + '.';
      put('tasks', make({ ...item, id, summary,
        awarder: item.rules.automatic ? 'Система' : item.rules.staff ? 'Команда «Спектра»' : 'Модератор или владелец',
        once: item.rules.once === true, capacity: item.difficulty === 'easy' ? null : item.code === 'help-event' ? 4 : 5,
        archived: false }));
    }
  });
  if (process.env.SPEKTR_OWNER_EMAIL && process.env.SPEKTR_OWNER_PASSWORD && !all('users').some(u => u.role === 'owner')) {
    const address = email(process.env.SPEKTR_OWNER_EMAIL);
    const password = process.env.SPEKTR_OWNER_PASSWORD;
    assert(password.length >= 12 && password.length <= 128, 'Пароль владельца должен содержать от 12 до 128 знаков.');
    const digest = await passwordRecord(password);
    tx(() => {
      if (all('users').some(u => u.role === 'owner')) return;
      const owner = put('users', newProfile({ first: 'Команда «Спектра»', last: '', role: 'owner' }));
      addAccount.run(owner.id, address, digest);
    });
  }
}

const assets = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/index.html': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
  '/github-design.css': ['github-design.css', 'text/css; charset=utf-8'],
  '/living.css': ['living.css', 'text/css; charset=utf-8'],
  '/living-prism.js': ['living-prism.js', 'text/javascript; charset=utf-8'],
  '/preview.js': ['preview.js', 'text/javascript; charset=utf-8'],
  '/spectrum-scene.js': ['spectrum-scene.js', 'text/javascript; charset=utf-8'],
  '/hero.webp': ['hero.webp', 'image/webp'],
  '/event-ink.webp': ['event-ink.webp', 'image/webp'],
  '/event-sun.webp': ['event-sun.webp', 'image/webp'],
  '/event-lilac.webp': ['event-lilac.webp', 'image/webp'],
  '/manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json'],
  '/icon.png': ['icon.png', 'image/png'],
  '/icon-large.png': ['icon-large.png', 'image/png'],
  '/sw.js': ['sw.js', 'text/javascript; charset=utf-8'],
};
const assetTypes = { '.mp4':'video/mp4', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2', '.bin': 'application/octet-stream' };
for (const directory of snapshot ? [] : ['assets', 'assets/crystal-motion']) {
  for (const file of readdirSync(resolve(__dirname, directory), { withFileTypes: true })) {
    const mime = assetTypes[extname(file.name)];
    if (file.isFile() && mime) assets['/' + directory + '/' + file.name] = [directory + '/' + file.name, mime];
  }
}
const staticFiles = new Map();

function serveMedia(user, id, res, req) {
  const source = '/api/media/' + id;
  const event = all('events').find(item => item.image === source &&
    (item.status === 'published' || (user && (item.author === user.id || editors.includes(user.role)))));
  const publicImage = event || all('partners').some(item => item.image === source || item.video === source) || all('news').some(item => item.image === source &&
    (!item.eventId || get('events', item.eventId)?.status === 'published'));
  const message = all('messages').find(m => m.media === id);
  assert(publicImage || (user && message && get('chats', message.chatId)?.members.includes(user.id)), 'Файл недоступен.', 404);
  const media = db.prepare('SELECT mime,content FROM media WHERE id=?').get(id);
  assert(media, 'Файл не найден.', 404);
  const buffer = Buffer.from(media.content);
  return sendMedia(req, res, buffer, { 'Content-Type': media.mime, 'Cache-Control': 'private, no-store' });
}

function sendMedia(req, res, buffer, headers) {
  headers['Accept-Ranges'] = 'bytes';
  if (req.headers.range) {
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range);
    const start = Number(range?.[1]);
    const end = Math.min(range?.[2] ? Number(range[2]) : buffer.length - 1, buffer.length - 1);
    if (!range || start > end || start >= buffer.length) {
      res.writeHead(416, { 'Content-Range': `bytes */${buffer.length}` });
      return res.end();
    }
    res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${buffer.length}`, 'Content-Length': end - start + 1 });
    return res.end(buffer.subarray(start, end + 1));
  }
  res.writeHead(200, { ...headers, 'Content-Length': buffer.length });
  res.end(buffer);
}

async function handle(req,res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' https: data: blob:; media-src 'self' https:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  try {
    const path = new URL(req.url, 'http://localhost').pathname;
    if (req.method === 'GET' && Object.hasOwn(assets, path)) {
      const [name, mime] = assets[path];
      let asset = staticFiles.get(name);
      if (!asset) {
        let content;
        try { content = readFileSync(resolve(__dirname, name)); } catch (error) {
          if (error.code === 'ENOENT') throw new InputError(404, 'Файл не найден.');
          throw error;
        }
        asset = { content, etag:'"' + createHash('sha256').update(content).digest('hex') + '"' };
        staticFiles.set(name, asset);
      }
      const headers = { 'Content-Type':mime, 'Cache-Control':'no-cache', ETag:asset.etag };
      if (req.headers['if-none-match'] === asset.etag) return res.writeHead(304, headers).end();
      if (mime === 'video/mp4') return sendMedia(req, res, asset.content, headers);
      res.writeHead(200, { ...headers, 'Content-Length':asset.content.length });
      return res.end(asset.content);
    }
    if (req.method === 'GET' && path === '/api/health') return json(res, 200, { ok: true });
    if (req.method === 'GET' && path === '/api/revision') return json(res, 200, {
      revision: revision(), user: current(req)?.id || null, season: seasonAt(Date.now()),
    });
    if (req.method === 'GET' && path === '/api/state') {
      upkeep();
      return json(res, 200, state(current(req)));
    }
    if (req.method === 'GET' && path.startsWith('/api/media/')) return serveMedia(current(req), path.slice(11), res, req);
    assert(req.method === 'POST' && ['/api/login', '/api/register', '/api/logout', '/api/action'].includes(path),
      'Страница не найдена.', 404);
    assert(!req.headers['sec-fetch-site'] || ['same-origin', 'none'].includes(req.headers['sec-fetch-site']), 'Запрос с другого сайта отклонён.', 403);
    const body = await readJson(req);
    if (path === '/api/logout') {
      const token = session(req);
      if (token) db.prepare('DELETE FROM sessions WHERE token=?').run(token);
      res.setHeader('Set-Cookie', cookie(req, '', 0));
      return json(res, 200, { ok: true });
    }
    if (path === '/api/action') {
      upkeep();
      const result = command(current(req), body);
      if (body.action === 'deleteAccount') res.setHeader('Set-Cookie', cookie(req, '', 0));
      return json(res, 200, { ok: true, result });
    }
    rateLimit(req);
    const address = trial ? field(body.email,'Логин',254).toLowerCase() : email(body.email);
    const password = typeof body.password === 'string' ? body.password : '';
    assert(password.length <= 128, 'Пароль слишком длинный.');
    if (path === '/api/login') {
      const account = accountByEmail.get(address);
      const valid = await checkPassword(password, account?.password);
      assert(account && valid, 'Логин или пароль не совпадают.', 401);
      signIn(req, res, account.id);
      return json(res, 200, { ok: true });
    }
    {
      assert(registration, 'Самостоятельная регистрация пока закрыта.', 403);
      checkTrialAddress(address, assert);
      if (trial) assert(all('users').filter(u=>u.trial).length < 100,'Регистрация временно приостановлена.',429);
      assert(body.privacyAccepted === true && body.privacyVersion === registration.version,
        'Откройте актуальный текст согласия на обработку персональных данных и подтвердите его.', 400);
    }
    assert(password.length >= 10, 'Пароль должен содержать не меньше 10 знаков.');
    const profile = newProfile({ first: field(body.first, 'Отображаемое имя', 80), last: '', role: 'member' });
    if (trial) profile.trial = true;
    const encoded = await passwordRecord(password);
    tx(() => {
      assert(!accountByEmail.get(address), 'Этот логин уже занят.', 409);
      addAccount.run(profile.id, address, encoded);
      put('users', profile);
      put('privacyReceipts', make({ id: profile.id, version: registration.version }));
    });
    signIn(req, res, profile.id);
    json(res, 201, { ok: true });
  } catch (error) {
    if (res.headersSent || res.destroyed) return res.end();
    if (error instanceof InputError) return json(res, error.status, { error: error.message });
    console.error(error);
    json(res, 500, { error: 'Возникла ошибка сервера. Повторите попытку.' });
  }
}

if (!snapshot){
const server=createServer(handle);
setup().then(() => {
  upkeep();
  const port = Number(process.env.PORT || 3000);
  server.listen(port, process.env.SPEKTR_HOST || '127.0.0.1', () => {
    console.log('Спектр · http://' + (process.env.SPEKTR_HOST || '127.0.0.1') + ':' + server.address().port);
  });
  setInterval(() => {
    try {
      upkeep();
      db.prepare('DELETE FROM mutations WHERE created<?').run(Date.now() - 7 * day);
    } catch (error) { console.error(error); }
  }, 60000).unref();
}).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
}


function clockTime(value) {
  const time = field(value, 'Время', 5);
  assert(/^([01]\d|2[0-3]):[0-5]\d$/.test(time), 'Укажите действительное время.');
  return time;
}

function eventFields(body, previous) {
  const time = clockTime(body.time);
  const zone = body.zone === undefined ? previous?.zone || '' : body.zone ? choice(body.zone, Object.keys(zones), 'Зона') : '';
  const end = zone || body.end ? clockTime(body.end || previous?.end) : '';
  assert(!end || time < end, 'Окончание должно быть позже начала.');
  const speakerId = field(body.speakerId, 'Спикер из участников', 60, false);
  const speaker = speakerId ? publicUser(find('users', speakerId)).name : field(body.speaker, 'Спикер', 100, false);
  return { title: field(body.title, 'Название'), date: date(body.date), time,
    description: field(body.description, 'Описание', 4000), place: field(body.place, 'Место', 180),
    speaker, speakerId, image: contentImage(body, previous), zone, end,
    capacity: body.capacity ? number(body.capacity, 'Вместимость', 1, 10000) : previous?.capacity,
    helpCapacity: body.helpCapacity ? number(body.helpCapacity, 'Квота помощников', 1, 10000) : previous?.helpCapacity,
    scheduleType: choice(body.scheduleType || previous?.scheduleType || 'event', ['event', 'training'], 'Тип') };
}

function onlyMember(id) {
  const user = find('users', id);
  assert(user.role === 'member', 'Выберите участника.');
  return user;
}

function saveMedia(value) {
  if (!value) return '';
  const match = /^data:(image\/(?:png|jpeg|webp|gif)|video\/(?:mp4|webm));base64,([A-Za-z0-9+/=]+)$/.exec(value);
  assert(match, 'Загрузите изображение PNG, JPEG, WebP, GIF или видео MP4, WebM.');
  const buffer = Buffer.from(match[2], 'base64');
  assert(buffer.length > 0 && buffer.length <= 6 * 1024 * 1024, 'Файл должен весить до 6 МБ.');
  const id = randomUUID();
  db.prepare('INSERT INTO media VALUES(?,?,?)').run(id, match[1], buffer);
  return id;
}

function contentImage(body, previous) {
  if (body.imageUpload) {
    const types = {
      'image/png': bytes => bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')),
      'image/jpeg': bytes => bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex')),
      'image/webp': bytes => bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP',
      'image/gif': bytes => ['GIF87a', 'GIF89a'].includes(bytes.toString('ascii', 0, 6)),
    };
    const match = /^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(body.imageUpload);
    assert(match && types[match[1]](Buffer.from(match[2], 'base64')), 'Загрузите изображение PNG, JPEG, WebP или GIF.');
    return '/api/media/' + saveMedia(body.imageUpload);
  }
  if (body.removeImage === true) return '';
  return body.image === undefined ? previous?.image || '' : link(body.image);
}

function command(user, { action, requestId, ...body }) {
  access(user, Object.keys(roles));
  if (requestId !== undefined) assert(typeof requestId === 'string' && /^[a-f0-9-]{36}$/.test(requestId), 'Некорректный номер операции.');
  if (!requestId) return tx(() => executeCommand(user, action, body));
  const signature = createHash('sha256').update(JSON.stringify([action, body])).digest('hex');
  return tx(() => {
    const cached = db.prepare('SELECT result FROM mutations WHERE actor=? AND key=?').get(user.id, requestId);
    if (cached) {
      const stored = JSON.parse(cached.result);
      assert(stored.signature === signature, 'Номер операции уже был использован.', 409);
      return stored.result;
    }
    const result = executeCommand(user, action, body);
    if (action !== 'deleteAccount') db.prepare('INSERT INTO mutations VALUES(?,?,?,?)')
      .run(user.id, requestId, JSON.stringify({ signature, result: result ?? null }), Date.now());
    return result;
  });
}

function executeCommand(user, action, body) {
  switch (action) {
      case 'profile': {
        const first = field(body.first, 'Отображаемое имя', 80);
        const updates = { first, last: '', birthday: '', phone: '', photo: '',
          about: user.role === 'member' ? '' : field(body.about, 'О себе', 500, false),
          title: user.role === 'member' ? '' : field(body.title, 'Должность', 100, false) };
        const address = user.trial ? field(body.email,'Логин',254).toLowerCase() : email(body.email);
        if (user.trial && address !== user.email) checkTrialAddress(address, assert);
        assert(!db.prepare('SELECT id FROM accounts WHERE email=? AND id<>?').get(address, user.id), 'Этот логин уже занят.', 409);
        db.prepare('UPDATE accounts SET email=? WHERE id=?').run(address, user.id);
        const profile = put('users', { ...get('users', user.id), ...updates });
        const task = get('tasks', 'catalog-profile');
        if (profile.role === 'member' && !task.archived && !all('bookings').some(item =>
          item.userId === user.id && item.taskId === task.id && item.status === 'done'))
          finishTask(task, profile, task.points, null, null, { occurrence: localDate() });
        return { id: profile.id };
      }
      case 'settings':
        return put('users', { ...get('users', user.id), settings: { alerts: body.alerts === true, email: false,
          theme: choice(body.theme, ['light', 'dark'], 'Тема') } });
      case 'alertsRead':
        for (const alert of all('alerts')) if (alert.to === user.id && !alert.read) put('alerts', { ...alert, read: true });
        return;
      case 'roleRequest':
      case 'idea':
      case 'support': {
        const type = { roleRequest: 'role', idea: 'idea', support: 'support' }[action];
        if (type === 'role') {
          access(user, ['member', 'specialist']);
          assert(!all('requests').some(r => r.type === 'role' && r.author === user.id && r.status === 'pending'),
            'У вас уже есть заявка на рассмотрении.', 409);
        }
        const request = put('requests', make({ type, author: user.id, status: 'pending',
          title: type === 'role' ? 'Заявка в модераторы' : field(body.title, 'Тема'),
          description: field(body.description, 'Описание', 3000),
          organizer: type === 'idea' ? field(body.organizer, 'Роль в идее', 160, false) : '' }));
        for (const person of all('users')) if ((type === 'role' ? ['owner'] : editors).includes(person.role))
          notify(person.id, 'Новая заявка · ' + request.title);
        return request;
      }
      case 'reviewRequest': {
        const request = find('requests', body.id);
        access(user, request.type === 'role' ? ['owner'] : editors);
        assert(request.status === 'pending', 'Заявка уже рассмотрена.', 409);
        const status = choice(body.status, ['approved', 'rejected'], 'Решение');
        const author = find('users', request.author);
        if (request.type === 'role' && status === 'approved') put('users', { ...author, role: 'moderator' });
        notify(author.id, request.title + (status === 'approved' ? ' · Одобрена' : ' · Отклонена'));
        return put('requests', { ...request, status, updatedAt: now() });
      }
      case 'role': {
        access(user, ['owner']);
        const target = find('users', body.id);
        assert(target.role !== 'owner', 'Права владельца меняются при передаче управления.');
        const role = choice(body.role, ['member', 'specialist', 'moderator'], 'Роль');
        notify(target.id, 'Новая роль · ' + roles[role]);
        return put('users', { ...target, role });
      }
      case 'transfer': {
        access(user, ['owner']);
        const target = find('users', body.id);
        assert(target.role === 'moderator', 'Управление можно передать модератору.');
        put('users', { ...get('users', user.id), role: 'moderator' });
        put('users', { ...target, role: 'owner' });
        notify(target.id, 'Вам передано управление «Спектром».');
        return;
      }
      case 'zoneBooking': {
        access(user, ['member']);
        const zone = choice(body.zone, Object.keys(zones), 'Зона');
        const start = clockTime(body.start);
        const end = clockTime(body.end);
        const day = date(body.date);
        assert(start < end, 'Окончание должно быть позже начала.');
        assert(Date.parse(day + 'T' + start + ':00+07:00') > Date.now(), 'Выберите время в будущем.');
        const item = make({ zone, date: day, start, end, author: user.id, status: 'pending', title: field(body.title, 'Цель брони') });
        assertZoneFree(item);
        for (const person of all('users')) if (editors.includes(person.role))
          notify(person.id, 'Новая заявка на бронирование · ' + zones[zone], { zoneBookingId: item.id });
        return put('zoneBookings', item);
      }
      case 'reviewZoneBooking':
      case 'cancelZoneBooking': {
        const item = find('zoneBookings', body.id);
        const review = action === 'reviewZoneBooking';
        if (review) access(user, editors);
        else assert(item.author === user.id || editors.includes(user.role), 'Нет доступа к брони.', 403);
        assert(review ? item.status === 'pending' : ['pending', 'confirmed'].includes(item.status), 'Бронь уже обработана.', 409);
        const status = review ? choice(body.status, ['confirmed', 'rejected'], 'Решение') : 'cancelled';
        if (status === 'confirmed') {
          assert(Date.parse(item.date + 'T' + item.start + ':00+07:00') > Date.now(), 'Время брони уже прошло.', 409);
          assertZoneFree(item, item.id);
        }
        notify(item.author, zones[item.zone] + ' · ' + ({ confirmed: 'бронь подтверждена', rejected: 'заявка отклонена', cancelled: 'бронь отменена' })[status],
          { zoneBookingId: item.id });
        return put('zoneBookings', { ...item, status });
      }
      case 'event': {
        access(user, staff);
        if (body.id) {
          access(user, editors);
          const event = find('events', body.id);
          assert(event.status === 'published', 'Для этой заявки используйте решение модерации.');
          const updated = { ...event, ...eventFields(body, event) };
          if (updated.zone) assertZoneFree(updated, updated.id);
          return put('events', updated);
        }
        const event = make({ ...eventFields(body), author: user.id, rsvp: {},
          staffReview: user.role === 'specialist' ? 'pending' : undefined });
        return publishEvent(event, user.id, body.news === true);
      }
      case 'reviewEvent': {
        access(user, editors);
        const event = find('events', body.id);
        const status = choice(body.status, ['approved', 'rejected'], 'Решение');
        if (event.status === 'published' && event.staffReview === 'pending') {
          notify(event.author, event.title + (status === 'approved' ? ' · Проверено' : ' · Снято с публикации'));
          return put('events', { ...event, status: status === 'approved' ? 'published' : 'rejected', staffReview: status });
        }
        assert(event.status === 'pending', 'Событие уже рассмотрено.', 409);
        if (status === 'approved') publishEvent(event, user.id, body.news === true);
        else put('events', { ...event, status: 'rejected' });
        notify(event.author, event.title + (status === 'approved' ? ' · Опубликовано' : ' · Отклонено'));
        return;
      }
      case 'rsvp': {
        access(user, ['member']);
        const event = find('events', body.id);
        assert(event.status === 'published', 'Событие ещё не опубликовано.');
        event.rsvp[user.id] = choice(body.response, reactions, 'Ваш ответ');
        return put('events', event);
      }
      case 'partner': {
        access(user, editors);
        assert(partnerDefaults.some(item => item.id === body.id), 'Партнёр не найден.', 404);
        const previous = get('partners', body.id);
        const image = contentImage({ imageUpload: body.imageUpload, removeImage: body.removeImage }, previous);
        let video = previous?.video;
        if (body.videoUpload) {
          const match = /^data:video\/(mp4|webm);base64,([A-Za-z0-9+/=]+)$/.exec(body.videoUpload);
          assert(match, 'Выберите видео MP4 или WebM.');
          const header = Buffer.from(match[2].slice(0, 24), 'base64');
          assert(match[1] === 'mp4' ? header.toString('ascii', 4, 8) === 'ftyp' :
            header.subarray(0, 4).equals(Buffer.from('1a45dfa3', 'hex')), 'Неверный формат видео.');
          video = '/api/media/' + saveMedia(body.videoUpload);
        } else if (body.removeVideo === true) video = '';
        return put('partners', { id: body.id, video, title: field(body.title, 'Название'),
          description: field(body.description, 'Описание', 4000), contacts: field(body.contacts, 'Контакты', 1000, false), image });
      }
      case 'news': {
        access(user, editors);
        const post = body.id ? find('news', body.id) : make({ author: user.id, likes: [], comments: [] });
        const updated = put('news', { ...post, title: field(body.title, 'Заголовок'),
          description: field(body.description, 'Текст новости', 6000), image: contentImage(body, post), video: link(body.video) });
        if (!body.id) announce('Новая публикация · ' + updated.title, user.id);
        return updated;
      }
      case 'like':
      case 'comment': {
        const post = find('news', body.id);
        assert(!post.eventId || get('events', post.eventId)?.status === 'published', 'Публикация недоступна.', 404);
        if (action === 'like') post.likes = post.likes.includes(user.id) ? post.likes.filter(id => id !== user.id) : [...post.likes, user.id];
        else post.comments.push(make({ author: user.id, text: field(body.text, 'Комментарий', 1000) }));
        put('news', post);
        return;
      }
      case 'task': {
        access(user, editors);
        const task = body.id ? find('tasks', body.id) : make({ author: user.id, archived: false });
        const difficulty = choice(body.difficulty, difficulties, 'Сложность');
        const active = all('bookings').filter(b => b.taskId === task.id && activeBooking(b)).length;
        assert(!active || task.difficulty === difficulty, 'У задания уже есть брони. Сложность зафиксирована.');
        const updated = put('tasks', { ...task, title: field(body.title, 'Название'),
          points: number(body.points, 'Награда'), summary: field(body.summary, 'Краткое описание', 280),
          description: field(body.description, 'Подробное описание', 4000), difficulty,
          capacity: difficulty === 'easy' ? null : number(body.capacity, 'Количество мест', Math.max(1, active), 10000),
          awarder: field(body.awarder, 'Кто начисляет баллы', 160), once: difficulty === 'easy' && body.once === true });
        if (!body.id) announce('Новое задание · ' + updated.title, user.id);
        return updated;
      }
      case 'bookTask': {
        access(user, ['member']);
        const task = find('tasks', body.id);
        assert(!task.archived && task.difficulty !== 'easy' && available(task) > 0, 'Свободных мест уже нет.', 409);
        const { rank, cap } = taskAccess[task.difficulty];
        assert(user.rank >= rank, 'Требуется уровень «' + ranks[rank] + '».', 403);
        const bookings = all('bookings').filter(booking => booking.userId === user.id);
        assert(!bookings.some(b => b.taskId === task.id && activeBooking(b) &&
          (!task.code || b.status !== 'done') && (!b.lockUntil || b.lockUntil > Date.now())),
          'Вы уже забронировали это задание.', 409);
        const open = bookings.filter(booking => ['reserved', 'confirmed'].includes(booking.status) &&
          get('tasks', booking.taskId)?.difficulty === task.difficulty).length;
        assert(open < cap, 'Лимит одновременных заданий этой сложности: ' + cap + '.', 409);
        return put('bookings', make({ taskId: task.id, userId: user.id, expires: Date.now() + day, status: 'reserved' }));
      }
      case 'confirmTask':
      case 'completeTask': {
        access(user, action === 'confirmTask' ? editors : staff);
        const task = find('tasks', body.taskId);
        const target = onlyMember(body.userId);
        assert(!task.archived || task.difficulty !== 'easy', 'Задание находится в архиве.', 409);
        const acceptable = item => item && item.taskId === task.id && item.userId === target.id &&
          (action === 'confirmTask' ? item.status === 'reserved' : task.difficulty === 'easy' ?
            item.status === 'done' : item.status === 'confirmed');
        const booking = body.bookingId ? get('bookings', body.bookingId) : all('bookings').find(acceptable);
        assert(!body.bookingId || acceptable(booking), 'Эта бронь не подходит для операции.', 409);
        if (action === 'confirmTask') {
          assert(booking?.status === 'reserved', 'Активная бронь не найдена.', 409);
          notify(target.id, 'Бронь подтверждена · ' + task.title);
          const confirmed = { ...booking, status: 'confirmed', confirmedAt: now() };
          if (task.rules?.activeDays) {
            confirmed.lockUntil = Date.now() + task.rules.activeDays * day;
            confirmed.finishBy = task.code === 'complex-idea' ? Date.now() + 60 * day : confirmed.lockUntil;
          }
          return put('bookings', confirmed);
        }
        if (task.difficulty === 'easy') assert(!task.once || !booking, 'За это задание баллы уже начислены.', 409);
        else assert(booking?.status === 'confirmed', 'Для начисления нужна подтверждённая бронь.', 409);
        const { facts, invited } = task.code ? taskFacts(task, target, user, body) : { facts: { attended: body.attended === true } };
        if (facts.occurrence && booking?.confirmedAt) assert(facts.occurrence >= localDate(Date.parse(booking.confirmedAt)),
          'Дата выполнения должна приходиться на период подтверждённой брони.', 409);
        const points = task.code === 'help-event' && body.variant === 'room' ? 15 : task.points;
        const completed = finishTask(task, target, points, user.id, task.difficulty !== 'easy' ? booking : null, facts);
        if (invited) confirmInvitedVisit(invited, facts.sourceId, facts.occurrence, user);
        return completed;
      }
      case 'gift': {
        access(user, editors);
        const gift = body.id ? find('gifts', body.id) : make({ author: user.id, archived: false });
        return put('gifts', { ...gift, title: field(body.title, 'Название'),
          description: field(body.description, 'Описание', 3000), price: number(body.price, 'Стоимость'),
          stock: number(body.stock, 'Остаток', 0, 10000), category: choice(body.category, categories, 'Категория'),
          image: link(body.image) });
      }
      case 'archive': {
        access(user, editors);
        const type = choice(body.type, ['tasks', 'gifts'], 'Раздел');
        return put(type, { ...find(type, body.id), archived: body.archived === true });
      }
      case 'redeem': {
        access(user, ['member']);
        const gift = find('gifts', body.id);
        assert(!gift.archived && gift.stock > 0, 'Эта награда закончилась.', 409);
        const member = onlyMember(user.id);
        adjust(member, -gift.price, 'Бронь · ' + gift.title, 'redeem', user.id);
        put('gifts', { ...gift, stock: gift.stock - 1 });
        return put('redemptions', make({ giftId: gift.id, title: gift.title, userId: user.id, price: gift.price, status: 'reserved' }));
      }
      case 'reviewRedemption': {
        access(user, editors);
        const item = find('redemptions', body.id);
        assert(item.status === 'reserved', 'Бронь уже обработана.', 409);
        const status = choice(body.status, ['collected', 'cancelled'], 'Решение');
        if (status === 'cancelled') {
          const profile = find('users', item.userId);
          // Возврат не является новой активностью или заработком.
          profile.balance += item.price;
          profile.season = seasonAt(Date.now());
          put('users', profile);
          put('ledger', make({ userId: profile.id, amount: item.price, reason: 'Возврат · ' + item.title,
            kind: 'refund', actor: user.id }));
          const gift = find('gifts', item.giftId);
          put('gifts', { ...gift, stock: gift.stock + 1 });
        }
        notify(item.userId, item.title + (status === 'collected' ? ' · Награда выдана' : ' · Бронь отменена, баллы возвращены'));
        return put('redemptions', { ...item, status });
      }
      case 'award':
      case 'penalty': {
        access(user, staff);
        const member = onlyMember(body.userId);
        const reason = field(body.reason, 'Причина', 300);
        const amount = action === 'award' ? number(body.amount, 'Количество баллов') : -Math.floor(member.balance * .05);
        adjust(member, amount, reason, action, user.id, { attended: action === 'award' && body.attended === true });
        return;
      }
      case 'rankSettings': {
        access(user, ['owner']);
        const config = { id: 'ranks' };
        for (const key of ['easy', 'earned', 'medium', 'hard']) config[key] = body[key] ? number(body[key], 'Порог ранга') : null;
        put('config', config);
        for (const member of all('users').filter(u => u.role === 'member')) put('users', { ...member, rank: rankFor(member) });
        return;
      }
      case 'mentor': {
        access(user, editors);
        const mentor = onlyMember(body.userId);
        const mentee = onlyMember(body.menteeId);
        assert(mentor.id !== mentee.id && mentee.rank >= 2, 'Подопечный должен достичь ранга «Люминофор».');
        assert(!mentor.mentored?.includes(mentee.id), 'Этот подопечный уже зачтён.', 409);
        mentor.mentored = [...(mentor.mentored || []), mentee.id];
        mentor.rank = rankFor(mentor);
        return put('users', mentor);
      }
      case 'chat': {
        const others = Array.isArray(body.members) ? [...new Set(body.members)].filter(id => id !== user.id) : [];
        assert(others.length > 0 && others.length <= 30, 'Выберите от 1 до 30 собеседников.');
        for (const id of others) find('users', id);
        const isGroup = body.group === true;
        assert(isGroup || others.length === 1, 'Для личного чата выберите одного человека.');
        const existing = !isGroup && all('chats').find(c => !c.group && c.members.includes(user.id) && c.members.includes(others[0]));
        return existing || put('chats', make({ group: isGroup, members: [user.id, ...others],
          title: isGroup ? field(body.title, 'Название группы', 120) : '' }));
      }
      case 'message': {
        const chat = find('chats', body.id);
        assert(chat.members.includes(user.id), 'Чат недоступен.', 403);
        const text = field(body.text, 'Сообщение', 3000, false);
        const media = saveMedia(body.media);
        assert(text || media, 'Добавьте сообщение или файл.');
        const message = put('messages', make({ chatId: chat.id, author: user.id, text, media,
          video: typeof body.media === 'string' && body.media.startsWith('data:video/') }));
        for (const id of chat.members) if (id !== user.id) notify(id, 'Новое сообщение · ' + publicUser(user).name);
        return { id: message.id };
      }
      case 'deleteAccount': {
        assert(user.role !== 'owner', 'Передайте управление модератору перед удалением профиля.');
        assert(body.confirm === 'Удалить', 'Введите «Удалить» для подтверждения.');
        db.prepare('DELETE FROM sessions WHERE account=?').run(user.id);
        db.prepare('DELETE FROM accounts WHERE id=?').run(user.id);
        db.prepare('DELETE FROM mutations WHERE actor=?').run(user.id);
        for (const type of ['users', 'bookings', 'zoneBookings', 'redemptions', 'ledger', 'alerts', 'requests', 'privacyReceipts']) {
          for (const entry of all(type)) if ([entry.id, entry.userId, entry.author, entry.to].includes(user.id)) {
            if (type === 'redemptions' && entry.status === 'reserved') {
              const gift = get('gifts', entry.giftId);
              if (gift) put('gifts', { ...gift, stock: gift.stock + 1 });
            }
            query.delete.run(type, entry.id);
          }
        }
        for (const message of all('messages')) if (message.author === user.id) {
          if (message.media) db.prepare('DELETE FROM media WHERE id=?').run(message.media);
          query.delete.run('messages', message.id);
        }
        for (const chat of all('chats')) if (chat.members.includes(user.id))
          put('chats', { ...chat, members: chat.members.filter(id => id !== user.id) });
        for (const event of all('events')) if (event.rsvp[user.id]) {
          delete event.rsvp[user.id];
          put('events', event);
        }
        return;
      }
      default:
        throw new InputError(404, 'Действие не найдено.');
  }
}
return {handle,setup,dump,db};
}
module.exports=createApp;
if(require.main===module) createApp();


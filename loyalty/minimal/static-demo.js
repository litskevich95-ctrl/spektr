'use strict';

if (location.protocol === 'file:' || document.documentElement.hasAttribute('data-static-demo')) {
  const states = window.spektrDemoStates;
  const storageKey = 'spektr-living-html-role';
  let role = 'guest';
  try {
    const savedRole = sessionStorage.getItem(storageKey);
    if (Object.hasOwn(states, savedRole)) role = savedRole;
  } catch {}

  function selectRole(nextRole) {
    role = nextRole;
    try { sessionStorage.setItem(storageKey, role); } catch {}
  }

  function partnerStorage(update) {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open('spektr-loyalty-partners-v1', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('partners', { keyPath:'id' });
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const transaction = db.transaction('partners', update ? 'readwrite' : 'readonly');
        const store = transaction.objectStore('partners');
        const operation = update ? store.put(update) : store.getAll();
        transaction.oncomplete = () => resolve(operation.result);
        transaction.onabort = () => reject(transaction.error);
        db.close();
      };
    });
  }

  function applyPartner(item) {
    for (const state of Object.values(states)) {
      const partner = state.partners?.find(entry => entry.id === item.id);
      if (partner) Object.assign(partner, item);
    }
  }

  const partnersReady = partnerStorage().then(items => items.forEach(applyPartner)).catch(() => {});

  window.spektrStaticDemo = {
    async request(path, body) {
      const state = states[role];
      switch (path) {
        case 'state':
          await partnersReady;
          return structuredClone(state);
        case 'demo':
          if (!Object.hasOwn(states, body.role) || body.role === 'guest') throw new Error('Выбери демо-кабинет.');
          selectRole(body.role);
          return { ok:true };
        case 'logout':
          selectRole('guest');
          return { ok:true };
        case 'action':
          if (body.action === 'partner' && ['owner', 'moderator'].includes(state.me?.role)) {
            const partner = state.partners.find(item => item.id === body.id);
            if (!partner || !body.title.trim() || !body.description.trim()) throw new Error('Проверь название и описание.');
            if (body.imageUpload && !/^data:image\/(png|jpeg|webp|gif);base64,/.test(body.imageUpload))
              throw new Error('Выбери изображение PNG, JPEG, WebP или GIF.');
            const video = body.videoUpload || (body.removeVideo ? '' : partner.video);
            const update = { id:partner.id, video, title:body.title.trim(), description:body.description.trim(),
              contacts:body.contacts.trim(), image:body.imageUpload || (body.removeImage ? '' : partner.image) };
            try { await partnerStorage(update); }
            catch { throw new Error('Браузер не смог сохранить карточку. Проверь доступ к хранилищу сайта.'); }
            applyPartner(update);
            return { ok:true };
          }
          if (state.me && body.action === 'settings') {
            state.me.settings = { alerts:body.alerts === true, email:false, theme:body.theme === 'dark' ? 'dark' : 'light' };
            return { ok:true };
          }
          if (state.me && body.action === 'alertsRead') {
            for (const alert of state.alerts) alert.read = true;
            return { ok:true };
          }
          break;
      }
      throw new Error('Сохранение изменений доступно в серверной версии «Спектра».');
    },
  };
}

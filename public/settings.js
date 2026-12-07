// ---------- настройки, как в WhatsApp ----------
const settingsBox = $('settings');
let settingsPage = 'home';
let privacyData = null;

const SVG = (d) => `<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><path d="${d}"/></svg>`;
const SICON = {
  general: SVG('M20 18c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2H4c-1.1 0-2 .9-2 2v10c0 1.1.9 2 2 2H0v2h24v-2h-4zM4 6h16v10H4V6z'),
  profile: SVG('M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 3a3 3 0 1 1 0 6 3 3 0 0 1 0-6zm0 14.2a7.2 7.2 0 0 1-6-3.2c0-2 4-3.1 6-3.1s6 1.1 6 3.1a7.2 7.2 0 0 1-6 3.2z'),
  account: SVG('M12.65 10A5.99 5.99 0 0 0 7 6c-3.31 0-6 2.69-6 6s2.69 6 6 6a5.99 5.99 0 0 0 5.65-4H17v4h4v-4h2v-4H12.65zM7 14c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2z'),
  privacy: SVG('M18 8h-1V6A5 5 0 0 0 7 6v2H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V10a2 2 0 0 0-2-2zM9 6a3 3 0 0 1 6 0v2H9V6zm3 11a2 2 0 1 1 0-4 2 2 0 0 1 0 4z'),
  chats: SVG('M20 2H4a2 2 0 0 0-2 2v18l4-4h14a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2zm-2 12H6v-2h12v2zm0-3H6V9h12v2zm0-3H6V6h12v2z'),
  av: SVG('M17 10.5V7a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-3.5l4 4v-11l-4 4z'),
  notif: SVG('M12 22c1.1 0 2-.9 2-2h-4a2 2 0 0 0 2 2zm6-6v-5c0-3.1-1.6-5.6-4.5-6.3V4a1.5 1.5 0 0 0-3 0v.7C7.6 5.4 6 7.9 6 11v5l-2 2v1h16v-1l-2-2z'),
  accounts: SVG('M16 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm-8 0a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm0 2c-2.3 0-7 1.2-7 3.5V19h14v-2.5C15 14.2 10.3 13 8 13zm8 0c-.3 0-.6 0-1 .1 1.2.9 2 2 2 3.4V19h6v-2.5c0-2.3-4.7-3.5-7-3.5z'),
  custom: SVG('M12 3a9 9 0 1 0 0 18c1.1 0 2-.9 2-2 0-.5-.2-1-.5-1.3-.3-.4-.5-.8-.5-1.3 0-1.1.9-2 2-2h2.4A4.6 4.6 0 0 0 21 9.8C21 5.9 17 3 12 3zM6.5 12a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3zm3-4a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3zm5 0a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3zm3 4a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3z'),
  keys: SVG('M20 5H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2zm-9 3h2v2h-2V8zm0 3h2v2h-2v-2zM8 8h2v2H8V8zm0 3h2v2H8v-2zM7 16H5v-2h2v2zm0-3H5v-2h2v2zm0-3H5V8h2v2zm10 6H8v-2h9v2zm2-3h-2v-2h2v2zm0-3h-2V8h2v2z'),
  out: SVG('M17 7l-1.4 1.4L18.2 11H8v2h10.2l-2.6 2.6L17 17l5-5-5-5zM4 5h8V3H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h8v-2H4V5z'),
};

const sw = (key, on) => `<label class="sw"><input type="checkbox" data-set="${key}"${on ? ' checked' : ''}><span></span></label>`;
const toggleRow = (key, title, sub) => `<div class="srow"><div class="grow"><div class="st">${title}</div>${sub ? `<div class="ss">${sub}</div>` : ''}</div>${sw(key, S[key])}</div>`;
function selectRow(key, title, options, cur, attr = 'data-set') {
  return `<div class="srow col"><div class="st">${title}</div><select class="sel" ${attr}="${key}">`
    + options.map(([v, l]) => `<option value="${esc(v)}"${String(v) === String(cur) ? ' selected' : ''}>${esc(l)}</option>`).join('')
    + '</select></div>';
}
const navRow = (page, ico, title, sub, extra = '') => `<div class="srow nav ${extra}" data-page="${page}"><div class="sico">${ico}</div><div class="grow"><div class="st">${title}</div>${sub ? `<div class="ss">${sub}</div>` : ''}</div></div>`;
const section = (t) => `<div class="ssec">${t}</div>`;

const HOME_ITEMS = [
  ['accounts', 'Аккаунты', 'Подключить ещё один аккаунт и переключаться между ними'],
  ['custom', 'Кастомизация', 'Цвета, фон чата, оформление'],
  ['general', 'Общие', 'Запуск и закрытие'],
  ['profile', 'Профиль', 'Имя, фото профиля, о себе'],
  ['account', 'Аккаунт', 'Информация аккаунта'],
  ['privacy', 'Конфиденциальность', 'Заблокированные контакты, исчезающие сообщения'],
  ['chats', 'Чаты', 'Тема, настройки чата'],
  ['av', 'Видео и звук', 'Микрофон и динамики'],
  ['notif', 'Уведомления', 'Сообщения, группы, звонки'],
  ['keys', 'Сочетания клавиш', 'Быстрые действия'],
];

function settingsHead(title, back) {
  return `<div class="shead"><button class="icon-btn" type="button" data-back="${back ? 1 : 0}" title="Назад">${back ? '←' : '✕'}</button><div class="stitle">${title}</div></div>`;
}

function myName() { return (typeof myProfileName === 'string' && myProfileName) || 'GWhatsApp'; }
let myProfileName = '';

function renderHome(filter = '') {
  const f = filter.trim().toLowerCase();
  const items = HOME_ITEMS.filter(([, t, s]) => !f || (t + ' ' + s).toLowerCase().includes(f));
  const ava = `<div class="avatar big sbig" id="sAvatar" style="--h:${hue(ownJid || 'me')}">${ownJid ? avatarInner(ownJid, myProfileName) : PERSON_SVG}</div>`;
  settingsBox.innerHTML = settingsHead(myName(), false)
    + '<div class="sbody"><label class="search-box ssearch"><input id="sSearch" placeholder="Поиск" autocomplete="off"></label>'
    + (f ? '' : ava)
    + items.map(([k, t, s]) => navRow(k, SICON[k], t, s)).join('')
    + (!f || 'выход'.includes(f) ? navRow('logout', SICON.out, 'Выход', '', 'danger') : '')
    + '</div>';
  const input = $('sSearch');
  input.value = filter;
  input.oninput = () => { const pos = input.selectionStart; renderHome(input.value); $('sSearch').focus(); $('sSearch').setSelectionRange(pos, pos); };
}

async function renderPage(page) {
  settingsPage = page;
  if (page === 'home') return renderHome();
  const titles = { custom: 'Кастомизация', accounts: 'Аккаунты', keys: 'Сочетания клавиш', general: 'Общие', profile: 'Изменить профиль', account: 'Аккаунт', privacy: 'Конфиденциальность', chats: 'Чаты', av: 'Видео и звук', notif: 'Уведомления', blocked: 'Заблокированные' };
  let html = settingsHead(titles[page] || '', true) + '<div class="sbody">';

  if (page === 'accounts') {
    html += '<div class="loading">Загрузка…</div></div>';
    settingsBox.innerHTML = html;
    const d = await window.gw.accounts();
    if (settingsPage !== 'accounts') return;
    settingsBox.innerHTML = settingsHead('Аккаунты', true) + '<div class="sbody">'
      + d.list.map((a) => {
        const title = a.name || (a.phone ? '+' + a.phone : 'Новый аккаунт');
        const sub = a.id === d.active ? 'Текущий аккаунт' + (a.phone ? ' · +' + a.phone : '') : (a.phone ? '+' + a.phone : 'Не подключён');
        return `<div class="srow nav" data-account="${esc(a.id)}"><div class="avatar sm" style="--h:${hue(a.id)}">${a.id === d.active && ownJid ? avatarInner(ownJid, title) : `<span>${esc(initials(title))}</span>`}</div>`
          + `<div class="grow"><div class="st">${esc(title)}</div><div class="ss">${esc(sub)}</div></div>`
          + (a.id === d.active ? '<span class="tag">активен</span>' : '')
          + `<button class="icon-btn" data-remove-account="${esc(a.id)}" type="button" title="Удалить аккаунт">✕</button></div>`;
      }).join('')
      + '<div class="srow"><button class="btn" id="addAccount" type="button">+ Добавить аккаунт</button></div>'
      + '<div class="shint">Одновременно подключён один аккаунт: при переключении текущий отключается, а выбранный подключается и догружает новые сообщения. Уведомления приходят только для подключённого аккаунта. Для нового аккаунта нужно отсканировать QR-код или ввести код по номеру.</div></div>';
    return;
  } else if (page === 'keys') {
    const emojis = ['❤️', '👍', '😂', '😮', '😢', '🙏'];
    html += section('Двойное нажатие по сообщению')
      + selectRow('dblAction', 'Действие', [['react', 'Быстрая реакция'], ['reply', 'Ответить на сообщение'], ['none', 'Ничего']], S.dblAction || 'react')
      + selectRow('dblEmoji', 'Реакция по двойному нажатию', emojis.map((x) => [x, x]), S.dblEmoji || '❤️')
      + section('Сочетания клавиш')
      + '<div class="keys pad">' + SHORTCUTS.map(([t, k]) => `<div class="krow"><span>${t}</span><span>${k.map((x) => `<kbd>${x}</kbd>`).join('')}</span></div>`).join('') + '</div>';
  } else if (page === 'custom') {
    html += customPageHtml();
  } else if (page === 'general') {
    html += section('Запуск и закрытие')
      + toggleRow('launchAtLogin', 'Запускать GWhatsApp при входе в Windows')
      + toggleRow('tray', 'Сворачивать в системный лоток', 'GWhatsApp будет продолжать работу после закрытия окна')
      + section('Язык')
      + '<div class="srow col"><div class="st">Язык интерфейса</div><div class="ss">Русский</div></div>'
      + selectRow('zoom', 'Размер шрифта', [[80, '80 %'], [90, '90 %'], [100, '100 %'], [110, '110 %'], [125, '125 %'], [150, '150 %']], S.zoom)
      + '<div class="shint">Увеличить или уменьшить размер можно и клавишами Ctrl+ и Ctrl−</div>';
  } else if (page === 'profile') {
    html += '<div class="loading">Загрузка…</div></div>';
    settingsBox.innerHTML = html;
    const p = await window.gw.profile(null);
    if (settingsPage !== 'profile') return;
    myProfileName = p.name || myProfileName;
    const inner = p.avatar ? `<img src="${esc(p.avatar)}" alt="">` : PERSON_SVG;
    settingsBox.innerHTML = settingsHead('Изменить профиль', true) + '<div class="sbody">'
      + `<div class="avatar big sbig" style="--h:${hue(ownJid || 'me')}">${inner}</div>`
      + section('О себе')
      + `<div class="srow"><input class="sinput" id="aboutInput" maxlength="139" value="${esc(p.about || '')}"><button class="btn small" id="aboutSave" type="button">Сохранить</button></div>`
      + section('Имя')
      + `<div class="srow"><input class="sinput" id="nameInput2" maxlength="60" value="${esc(p.name || '')}"><button class="btn small" id="nameSave2" type="button">Сохранить</button></div>`
      + section('Телефон')
      + `<div class="srow"><div class="grow st">${p.number ? '+' + esc(p.number) : '—'}</div><button class="icon-btn" id="copyPhone" type="button" title="Копировать">⧉</button></div>`
      + '<div class="shint">Сменить фото профиля из приложения нельзя: WhatsApp требует для этого библиотеку обработки изображений, которой в клиенте нет.</div></div>';
    $('aboutSave').onclick = async () => { const r = await window.gw.setAbout($('aboutInput').value); toast(r.error || 'Сохранено'); };
    $('nameSave2').onclick = async () => {
      const r = await window.gw.rename(null, $('nameInput2').value);
      if (r.error) return toast(r.error);
      myProfileName = r.name; toast('Имя сохранено'); loadChats();
    };
    $('copyPhone').onclick = () => navigator.clipboard.writeText('+' + p.number).then(() => toast('Номер скопирован'));
    return;
  } else if (page === 'account') {
    html += navRow('url:https://faq.whatsapp.com/', SVG('M12 1L3 5v6c0 5.6 3.8 10.7 9 12 5.2-1.3 9-6.4 9-12V5l-9-4z'), 'Уведомления безопасности', 'Справка WhatsApp')
      + navRow('url:https://faq.whatsapp.com/', SVG('M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6zm2 16H8v-2h8v2zm0-4H8v-2h8v2zm-3-5V3.5L18.5 9H13z'), 'Запросить информацию аккаунта', 'Это делается в WhatsApp на телефоне')
      + navRow('url:https://faq.whatsapp.com/', SVG('M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm1 15h-2v-6h2v6zm0-8h-2V7h2v2z'), 'Как удалить свой аккаунт', 'Справка WhatsApp')
      + '<div class="shint">Эти пункты открывают справочный сайт WhatsApp в браузере.</div>';
  } else if (page === 'privacy') {
    html += '<div class="loading">Загрузка…</div></div>';
    settingsBox.innerHTML = html;
    const d = await window.gw.privacyGet();
    if (settingsPage !== 'privacy') return;
    if (d.error) { settingsBox.innerHTML = settingsHead('Конфиденциальность', true) + `<div class="sbody"><div class="loading">${esc(d.error)}</div></div>`; return; }
    privacyData = d;
    const p = d.p || {};
    const who = [['all', 'Все'], ['contacts', 'Мои контакты'], ['contact_blacklist', 'Мои контакты, кроме…'], ['none', 'Никто']];
    settingsBox.innerHTML = settingsHead('Конфиденциальность', true) + '<div class="sbody">'
      + section('Кто видит мою личную информацию')
      + selectRow('last', 'Время последнего посещения', who, p.last || 'all', 'data-priv')
      + selectRow('online', 'Статус «в сети»', [['all', 'Все'], ['match_last_seen', 'Как время посещения']], p.online || 'all', 'data-priv')
      + selectRow('profile', 'Фото профиля', who, p.profile || 'all', 'data-priv')
      + selectRow('status', 'Информация (о себе)', who, p.status || 'all', 'data-priv')
      + `<div class="srow"><div class="grow"><div class="st">Отчёты о прочтении</div><div class="ss">Если выключить, вы не будете отправлять и получать эти отчёты (в группах они остаются)</div></div><label class="sw"><input type="checkbox" data-priv-sw="readreceipts"${p.readreceipts === 'none' ? '' : ' checked'}><span></span></label></div>`
      + section('Исчезающие сообщения')
      + selectRow('disappearing', 'Таймер по умолчанию', [[0, 'Выкл.'], [86400, '24 часа'], [604800, '7 дней'], [7776000, '90 дней']], d.disappearing, 'data-priv')
      + section('Прочее')
      + selectRow('groupadd', 'Кто может добавлять меня в группы', [['all', 'Все'], ['contacts', 'Мои контакты'], ['contact_blacklist', 'Мои контакты, кроме…']], p.groupadd || 'all', 'data-priv')
      + selectRow('calladd', 'Звонки', [['all', 'От всех'], ['known', 'Только от контактов']], p.calladd || 'all', 'data-priv')
      + navRow('blocked', SICON.privacy, 'Заблокированные', String(d.blocked.length))
      + '</div>';
    return;
  } else if (page === 'blocked') {
    const d = privacyData || { blocked: [] };
    html += d.blocked.length
      ? d.blocked.map((b) => `<div class="srow"><div class="grow st">${esc(b.name)}</div><button class="btn small ghost" data-unblock="${esc(b.jid)}" type="button">Разблокировать</button></div>`).join('')
      : '<div class="shint">Заблокированных контактов нет</div>';
  } else if (page === 'chats') {
    html += section('Отображение')
      + selectRow('theme', 'Тема', [['dark', 'Тёмная'], ['light', 'Светлая'], ['system', 'Как в системе']], S.theme)
      + section('Настройки чата')
      + toggleRow('autoPhotos', 'Автоматически загружать фото', 'Показывать фото в чате без открытия')
      + toggleRow('spellcheck', 'Проверка орфографии', 'Проверка правописания при вводе')
      + toggleRow('emojiReplace', 'Замена текста на смайлики', 'Например, :) станет 🙂 (после пробела)')
      + toggleRow('enterSends', 'Отправка клавишей ВВОД', 'Если выключено, сообщение отправляет Ctrl+ВВОД');
  } else if (page === 'av') {
    html += '<div class="loading">Загрузка устройств…</div></div>';
    settingsBox.innerHTML = html;
    let devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
    if (devices.length && devices.every((d) => !d.label)) {
      try { (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach((t) => t.stop()); devices = await navigator.mediaDevices.enumerateDevices(); } catch {}
    }
    if (settingsPage !== 'av') return;
    const list = (kind) => [['', 'По умолчанию'], ...devices.filter((d) => d.kind === kind && d.deviceId !== 'default').map((d) => [d.deviceId, d.label || 'Устройство'])];
    settingsBox.innerHTML = settingsHead('Видео и звук', true) + '<div class="sbody">'
      + selectRow('micId', 'Микрофон', list('audioinput'), S.micId)
      + selectRow('speakerId', 'Динамики', list('audiooutput'), S.speakerId)
      + '<div class="shint">Микрофон используется для голосовых сообщений, динамики для их воспроизведения. Камера не нужна: видеозвонки в клиенте недоступны.</div></div>';
    return;
  } else if (page === 'notif') {
    html += selectRow('banners', 'Показывать баннеры уведомлений', [['unfocused', 'Когда окно неактивно'], ['never', 'Никогда']], S.banners)
      + toggleRow('notifyMessages', 'Сообщения')
      + toggleRow('notifyGroups', 'Группы')
      + toggleRow('notifyCalls', 'Звонки', 'Сообщать о входящих звонках')
      + toggleRow('preview', 'Предпросмотр сообщений', 'Показывать текст сообщения в уведомлении')
      + '<div class="shint">Для чатов с отключённым звуком уведомления не показываются.</div>';
  }
  settingsBox.innerHTML = html + '</div>';
}

async function openSettings(page = 'home') {
  settingsBox.classList.add('show');
  const st = await window.gw.getStatus();
  myProfileName = st.me?.name || myProfileName;
  renderPage(page);
}
function closeSettings() { settingsBox.classList.remove('show'); settingsBox.innerHTML = ''; }

settingsBox.addEventListener('click', async (e) => {
  const back = e.target.closest('[data-back]');
  if (back) {
    if (back.dataset.back === '0') return closeSettings();
    return renderPage(settingsPage === 'blocked' ? 'privacy' : 'home');
  }
  const unb = e.target.closest('[data-unblock]');
  if (unb) {
    const r = await window.gw.unblock(unb.dataset.unblock);
    if (r.error) return toast(r.error);
    privacyData.blocked = privacyData.blocked.filter((b) => b.jid !== unb.dataset.unblock);
    toast('Контакт разблокирован');
    return renderPage('blocked');
  }
  const rm = e.target.closest('[data-remove-account]');
  if (rm) {
    e.stopPropagation();
    const id = rm.dataset.removeAccount;
    const d = await window.gw.accounts();
    const active = id === d.active;
    if (d.list.length < 2 && !active) return;
    const v = await askDialog('Удалить аккаунт?', active
      ? 'Приложение отвяжется от этого аккаунта WhatsApp, его локальные чаты и сообщения будут удалены.'
      : 'Локальные данные этого аккаунта будут удалены. Само устройство останется в «Связанных устройствах» на телефоне: удалите его там вручную.',
      [{ label: 'Удалить', value: 'ok', cls: 'danger' }, { label: 'Отмена', value: null }]);
    if (v !== 'ok') return;
    const r = await window.gw.removeAccount(id);
    if (r.error) return toast(r.error);
    toast('Аккаунт удалён');
    return renderPage('accounts');
  }
  if (e.target.closest('#addAccount')) {
    closeSettings();
    await window.gw.addAccount();
    return;
  }
  const acc = e.target.closest('[data-account]');
  if (acc) {
    await window.gw.switchAccount(acc.dataset.account);
    closeSettings();
    return;
  }
  const nav = e.target.closest('[data-page]');
  if (!nav) return;
  const page = nav.dataset.page;
  if (page === 'logout') return doLogout();
  if (page.startsWith('url:')) return window.gw.openUrl(page.slice(4));
  renderPage(page);
});

settingsBox.addEventListener('change', async (e) => {
  const el = e.target;
  if (el.dataset.set) {
    const key = el.dataset.set;
    let value = el.type === 'checkbox' ? el.checked : el.value;
    if (key === 'zoom') value = Number(value);
    S = await window.gw.settingsSet({ [key]: value });
    applyLocalSettings();
  } else if (el.dataset.priv) {
    const r = await window.gw.privacySet(el.dataset.priv, el.value);
    toast(r.error || 'Сохранено');
  } else if (el.dataset.privSw) {
    const r = await window.gw.privacySet(el.dataset.privSw, el.checked ? 'all' : 'none');
    toast(r.error || 'Сохранено');
  }
});

async function doLogout() {
  const v = await askDialog('Выйти из аккаунта?', 'Приложение отвяжется от вашего WhatsApp, а локальные чаты и сообщения на этом компьютере будут удалены. Чтобы войти снова, потребуется QR-код или код по номеру.',
    [{ label: 'Выйти', value: 'ok', cls: 'danger' }, { label: 'Отмена', value: null }]);
  if (v !== 'ok') return;
  closeSettings();
  await window.gw.logout();
  currentJid = null;
  $('chatView').style.display = 'none';
  loadChats();
}


// ---------- кастомизация ----------
const WALL_GRADS = [
  'linear-gradient(160deg,#0f2027,#203a43,#2c5364)',
  'linear-gradient(160deg,#2b1020,#7a2e3a,#d9784a)',
  'linear-gradient(160deg,#0b1f14,#1c4a2e,#4c8c55)',
  'linear-gradient(160deg,#12082a,#3b1f7a,#7b5cff)',
  'linear-gradient(180deg,#0b1026,#1b2a5c)',
  'linear-gradient(135deg,#0f2027,#2c7a6e,#5be0a8)',
  'linear-gradient(160deg,#ffe3d1,#ffc4d6)',
  'linear-gradient(160deg,#d6f1ff,#e8e2ff)',
];
const PRESETS = [
  { name: 'Классика', accent: '#00a884', out: '#005c4b', inn: '#202c33', panel: '#111b21', head: '#202c33', bg: '#0b141a', text: '#e9edef', wallType: 'default' },
  { name: 'Океан', accent: '#29b6f6', out: '#0b5d8a', inn: '#1b2a3a', panel: '#0f1c2a', head: '#172638', bg: '#0a1420', text: '#e6f1fa', wallType: 'gradient', wallGrad: 0 },
  { name: 'Закат', accent: '#ff7a59', out: '#a8431f', inn: '#3a2530', panel: '#241520', head: '#331d2b', bg: '#1a0f18', text: '#fbeee8', wallType: 'gradient', wallGrad: 1 },
  { name: 'Лес', accent: '#5fd068', out: '#1f6b3a', inn: '#1f2d24', panel: '#121c16', head: '#1a2820', bg: '#0c140f', text: '#e8f3ea', wallType: 'gradient', wallGrad: 2 },
  { name: 'Сакура', accent: '#ff6fa5', out: '#b03a6b', inn: '#36222c', panel: '#231520', head: '#321e2b', bg: '#190e16', text: '#fdeaf2', wallType: 'pattern', wallColor: '#1d1019', wallPattern: 'dots' },
  { name: 'Фиолет', accent: '#9b7cff', out: '#5a3fc0', inn: '#261f3d', panel: '#171329', head: '#221b38', bg: '#0f0b1d', text: '#ece8ff', wallType: 'gradient', wallGrad: 3 },
  { name: 'Мята', accent: '#00a884', out: '#d3f6e5', inn: '#ffffff', panel: '#ffffff', head: '#eef7f3', bg: '#e3f1ea', text: '#12251d', wallType: 'pattern', wallColor: '#dcefe6', wallPattern: 'grid' },
  { name: 'Графит', accent: '#b0bec5', out: '#3a4750', inn: '#262d33', panel: '#1a1f23', head: '#242b30', bg: '#121619', text: '#e8eaed', wallType: 'default' },
];
const PRESET_KEYS = ['accent', 'out', 'inn', 'panel', 'head', 'bg', 'text', 'wallType', 'wallColor', 'wallGrad', 'wallPattern'];

function lum(hex) {
  const c = String(hex).replace('#', '');
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(c.substr(i, 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const textOn = (hex) => (lum(hex) > 0.4 ? '#111b21' : '#e9edef');

function wallpaperCss(c) {
  const col = c.wallColor || '#0b141a';
  const ov = lum(col) > 0.5 ? '0,0,0' : '255,255,255';
  switch (c.wallType) {
    case 'color': return col;
    case 'gradient': return WALL_GRADS[c.wallGrad || 0];
    case 'pattern':
      if (c.wallPattern === 'grid') return `linear-gradient(rgba(${ov},.06) 1px, transparent 1px) 0 0/28px 28px, linear-gradient(90deg, rgba(${ov},.06) 1px, transparent 1px) 0 0/28px 28px, ${col}`;
      if (c.wallPattern === 'diag') return `repeating-linear-gradient(45deg, rgba(${ov},.05) 0 2px, transparent 2px 18px), ${col}`;
      return `radial-gradient(rgba(${ov},.09) 1.6px, transparent 1.7px) 0 0/24px 24px, ${col}`;
    case 'image': return 'var(--wall-img) center / cover no-repeat';
    default: return 'none';
  }
}

function applyCustom() {
  const c = S.custom || {};
  const st = document.documentElement.style;
  const set = (k, v) => (v === undefined || v === null || v === '' ? st.removeProperty(k) : st.setProperty(k, v));
  set('--accent', c.accent);
  set('--on-accent', c.accent ? (lum(c.accent) > 0.45 ? '#0b141a' : '#ffffff') : null);
  set('--out', c.out);
  set('--out-text', c.out ? textOn(c.out) : null);
  set('--in', c.inn);
  set('--in-text', c.inn ? textOn(c.inn) : null);
  set('--panel', c.panel);
  set('--head', c.head);
  set('--bg', c.bg);
  const text = c.text || (c.panel ? textOn(c.panel) : null);
  set('--text', text);
  if (c.panel || c.head || text) {
    set('--hover', 'color-mix(in srgb, var(--panel), var(--text) 5%)');
    set('--sel', 'color-mix(in srgb, var(--head), var(--text) 9%)');
    set('--menu', 'color-mix(in srgb, var(--head), var(--panel) 40%)');
    set('--line', 'color-mix(in srgb, var(--panel), var(--text) 10%)');
    set('--muted', 'color-mix(in srgb, var(--text) 58%, var(--panel))');
  } else ['--hover', '--sel', '--menu', '--line', '--muted'].forEach((k) => st.removeProperty(k));

  const type = c.wallType || 'default';
  document.body.classList.toggle('has-wall', type !== 'default');
  set('--wall', wallpaperCss(c));
  set('--wall-dim', type === 'default' ? null : String((c.dim || 0) / 100));
  set('--wall-blur', c.blur ? c.blur + 'px' : null);
  set('--radius', c.radius != null ? c.radius + 'px' : null);
  set('--msg-font', c.msgFont ? c.msgFont + 'px' : null);
  const dens = { compact: ['1px', '3px'], spacious: ['6px', '9px'] }[c.density];
  set('--msg-gap', dens ? dens[0] : null);
  set('--pad-y', dens ? dens[1] : null);
  set('--av-radius', c.avatar === 'squircle' ? '30%' : null);
  document.body.classList.toggle('no-anim', c.anim === false);
}

let wallLoaded = false;
async function loadWallpaper(force) {
  if (wallLoaded && !force) return;
  wallLoaded = true;
  const url = await window.gw.wallpaperGet();
  if (url) document.documentElement.style.setProperty('--wall-img', `url("${url}")`);
  else document.documentElement.style.removeProperty('--wall-img');
}

let custTimer = null;
function saveCustomSoon() {
  clearTimeout(custTimer);
  custTimer = setTimeout(() => window.gw.settingsSet({ custom: S.custom }), 300);
}
function setCustom(patch, rerender) {
  S.custom = { ...(S.custom || {}), ...patch };
  applyCustom();
  saveCustomSoon();
  if (rerender) renderCustomKeepScroll();
}
function renderCustomKeepScroll() {
  const top = settingsBox.querySelector('.sbody')?.scrollTop || 0;
  renderPage('custom').then(() => { const b = settingsBox.querySelector('.sbody'); if (b) b.scrollTop = top; });
}

const curVar = (name) => {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return /^#[0-9a-f]{6}$/i.test(v) ? v : '#808080';
};
const colorRow = (key, label, cssVar) => `<div class="crow"><div class="grow">${label}</div><input type="color" data-cust="${key}" value="${(S.custom || {})[key] || curVar(cssVar)}"></div>`;
const rangeRow = (key, label, min, max, val, unit = '') => `<div class="crow"><div class="grow">${label}</div><input type="range" data-cust="${key}" data-unit="${unit}" min="${min}" max="${max}" value="${val}"><span class="rval">${val}${unit}</span></div>`;

function customPageHtml() {
  const c = S.custom || {};
  const type = c.wallType || 'default';
  let html = section('Готовые темы') + '<div class="swatches">'
    + PRESETS.map((p, i) => `<div class="swatch${PRESET_KEYS.every((k) => (c[k] ?? undefined) === (p[k] ?? undefined) || p[k] === undefined && c[k] === undefined) ? ' on' : ''}" data-preset="${i}" style="background:${p.wallType === 'gradient' ? WALL_GRADS[p.wallGrad] : p.bg}"><i class="a" style="background:${p.inn}"></i><i class="b" style="background:${p.out}"></i><div class="swlabel">${p.name}</div></div>`).join('')
    + '</div>'
    + section('Цвета')
    + colorRow('accent', 'Акцентный цвет', '--accent')
    + colorRow('out', 'Мои сообщения', '--out')
    + colorRow('inn', 'Входящие сообщения', '--in')
    + colorRow('panel', 'Список чатов', '--panel')
    + colorRow('head', 'Шапки и поле ввода', '--head')
    + colorRow('bg', 'Фон приложения', '--bg')
    + colorRow('text', 'Цвет текста', '--text')
    + section('Фон чата')
    + selectRow('wallType', 'Тип фона', [['default', 'Стандартный'], ['color', 'Цвет'], ['gradient', 'Градиент'], ['pattern', 'Узор'], ['image', 'Своя картинка']], type, 'data-cust');
  if (type === 'color' || type === 'pattern') html += colorRow('wallColor', 'Цвет фона', '--bg');
  if (type === 'pattern') html += selectRow('wallPattern', 'Узор', [['dots', 'Точки'], ['grid', 'Сетка'], ['diag', 'Диагонали']], c.wallPattern || 'dots', 'data-cust');
  if (type === 'gradient') html += '<div class="wallgrid">' + WALL_GRADS.map((g, i) => `<div class="wall${(c.wallGrad || 0) === i ? ' on' : ''}" data-grad="${i}" style="background:${g}"></div>`).join('') + '</div>';
  if (type === 'image') html += '<div class="btnrow"><button class="btn small" id="wallPick" type="button">Выбрать картинку…</button><button class="btn small ghost" id="wallClear" type="button">Убрать</button></div>';
  if (type !== 'default') html += rangeRow('dim', 'Затемнение', 0, 80, c.dim || 0, '%') + rangeRow('blur', 'Размытие', 0, 20, c.blur || 0, 'px');
  html += section('Оформление')
    + rangeRow('radius', 'Скругление сообщений', 4, 24, c.radius ?? 12, 'px')
    + rangeRow('msgFont', 'Размер текста сообщений', 12, 20, c.msgFont || 14.5, 'px')
    + selectRow('density', 'Плотность', [['normal', 'Обычная'], ['compact', 'Компактная'], ['spacious', 'Свободная']], c.density || 'normal', 'data-cust')
    + selectRow('avatar', 'Форма аватарок', [['circle', 'Круг'], ['squircle', 'Скруглённый квадрат']], c.avatar || 'circle', 'data-cust')
    + `<div class="srow"><div class="grow"><div class="st">Анимации</div><div class="ss">Плавные переходы и появление окон</div></div><label class="sw"><input type="checkbox" data-cust-sw="anim"${c.anim === false ? '' : ' checked'}><span></span></label></div>`
    + '<div class="btnrow"><button class="btn small ghost" id="custReset" type="button">Сбросить кастомизацию</button></div>';
  return html;
}

settingsBox.addEventListener('input', (e) => {
  const el = e.target;
  const key = el.dataset.cust;
  if (!key) return;
  let v = el.type === 'range' ? Number(el.value) : el.value;
  if (key === 'dim' || key === 'blur' || key === 'radius' || key === 'msgFont') {
    const lbl = el.parentElement.querySelector('.rval');
    if (lbl) lbl.textContent = v + (el.dataset.unit || '');
  }
  setCustom({ [key]: v }, el.tagName === 'SELECT');
});
settingsBox.addEventListener('change', (e) => {
  const sw = e.target.dataset.custSw;
  if (sw) setCustom({ [sw]: e.target.checked });
});
settingsBox.addEventListener('click', async (e) => {
  const preset = e.target.closest('[data-preset]');
  if (preset) {
    const p = PRESETS[Number(preset.dataset.preset)];
    const next = { ...(S.custom || {}) };
    PRESET_KEYS.forEach((k) => { if (p[k] === undefined) delete next[k]; else next[k] = p[k]; });
    S.custom = next;
    applyCustom(); saveCustomSoon(); renderCustomKeepScroll();
    return;
  }
  const grad = e.target.closest('[data-grad]');
  if (grad) return setCustom({ wallGrad: Number(grad.dataset.grad) }, true);
  if (e.target.closest('#wallPick')) {
    const r = await window.gw.wallpaperPick();
    if (r.canceled) return;
    if (r.error) return toast(r.error);
    await loadWallpaper(true);
    return setCustom({ wallType: 'image' }, true);
  }
  if (e.target.closest('#wallClear')) {
    await window.gw.wallpaperClear();
    await loadWallpaper(true);
    return setCustom({ wallType: 'default' }, true);
  }
  if (e.target.closest('#custReset')) {
    S.custom = {};
    applyCustom(); saveCustomSoon(); renderCustomKeepScroll();
    toast('Кастомизация сброшена');
  }
});

// ---------- сочетания клавиш ----------
const SHORTCUTS = [
  ['Пометить как непрочитанное', ['Ctrl', 'Shift', 'U']],
  ['Без звука', ['Ctrl', 'Shift', 'M']],
  ['Архивировать чат', ['Ctrl', 'Shift', 'A']],
  ['Закрепить чат', ['Ctrl', 'Alt', 'Shift', 'P']],
  ['Поиск', ['Ctrl', 'Alt', '/']],
  ['Следующий чат', ['Ctrl', ']']],
  ['Предыдущий чат', ['Ctrl', '[']],
  ['Закрыть чат', ['Esc']],
  ['Профиль и информация', ['Ctrl', 'Alt', 'P']],
  ['Настройки', ['Alt', 'S']],
];
function showShortcuts() {
  $('modal').classList.add('show');
  profileTarget = undefined;
  $('modalBody').onclick = null;
  $('modalBody').innerHTML = '<div class="pname" style="margin-bottom:12px">Сочетания клавиш</div><div class="keys">'
    + SHORTCUTS.map(([t, k]) => `<div class="krow"><span>${t}</span><span>${k.map((x) => `<kbd>${x}</kbd>`).join('')}</span></div>`).join('') + '</div>';
}

window.gw.onAccountChanged(() => {
  currentJid = null;
  chats = [];
  showArchived = false;
  avatarCache.clear();
  avatarRequested.clear();
  thumbCache.forEach((u) => URL.revokeObjectURL(u));
  thumbCache.clear();
  $('chatView').style.display = 'none';
  $('empty').style.display = 'flex';
  renderMe(null);
  renderChats();
  loadChats();
});

// ---------- применение настроек ----------
function applyLocalSettings() {
  applyCustom();
  loadWallpaper();
  const dark = S.theme === 'system' ? matchMedia('(prefers-color-scheme: dark)').matches : S.theme !== 'light';
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  $('text').spellcheck = S.spellcheck !== false;
}

$('settingsBtn').addEventListener('click', () => (settingsBox.classList.contains('show') ? closeSettings() : openSettings()));
$('meAvatar').addEventListener('click', (e) => { e.stopImmediatePropagation(); openSettings('profile'); }, true);

// ---------- горячие клавиши ----------
document.addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  const code = e.code;
  const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName);
  const overlay = ['modal', 'picker', 'dlg', 'lightbox', 'ctx'].some((id) => $(id).classList.contains('show'));
  const cur = chats.find((c) => c.jid === currentJid);

  if (e.altKey && !e.ctrlKey && !e.shiftKey && code === 'KeyS') { e.preventDefault(); return settingsBox.classList.contains('show') ? closeSettings() : openSettings(); }
  if (e.ctrlKey && e.altKey && !e.shiftKey && code === 'Slash') { e.preventDefault(); closeSettings(); return $('search').focus(); }
  if (e.ctrlKey && e.altKey && !e.shiftKey && code === 'KeyP' && currentJid) { e.preventDefault(); return openProfile(currentJid); }
  if (e.ctrlKey && e.altKey && e.shiftKey && code === 'KeyP' && cur) { e.preventDefault(); return chatAction(cur.jid, 'pin', !cur.pinned); }
  if (e.ctrlKey && e.shiftKey && !e.altKey && cur) {
    if (code === 'KeyU') { e.preventDefault(); return chatAction(cur.jid, 'unread', !(cur.unread || cur.markedUnread)); }
    if (code === 'KeyA') { e.preventDefault(); return chatAction(cur.jid, 'archive', !cur.archived); }
    if (code === 'KeyM') { e.preventDefault(); return chatAction(cur.jid, 'mute', cur.mutedUntil > Date.now() ? 0 : 8 * 3600000); }
  }
  if (e.ctrlKey && !e.altKey && !e.shiftKey && (code === 'BracketRight' || code === 'BracketLeft')) {
    e.preventDefault();
    const list = chats.filter((c) => !c.archived);
    if (!list.length) return;
    const i = list.findIndex((c) => c.jid === currentJid);
    const next = code === 'BracketRight' ? (i + 1) % list.length : (i <= 0 ? list.length - 1 : i - 1);
    return openChat(list[next].jid);
  }
  if (e.key === 'Escape' && !e.defaultPrevented && settingsBox.classList.contains('show')) return closeSettings();
  if (e.key === 'Escape' && !e.defaultPrevented && !overlay && !selecting && currentJid) {
    if (typing && document.activeElement.id === 'search') return;
    currentJid = null;
    $('chatView').style.display = 'none';
    $('empty').style.display = 'flex';
    renderChats();
  }
});

// ---------- старт ----------
window.gw.settingsGet().then((s) => { S = s; applyLocalSettings(); });
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyLocalSettings);

let chats = [];
let currentJid = null;
let query = '';
let connected = false;
let ownJid = null;
let profileTarget; // для кого открыт профиль (undefined — закрыт, null — свой)
let msgById = new Map();
let curMsgs = [];
let replyTo = null;       // id сообщения, на которое отвечаем
let selecting = false;
let selected = new Set();
let pendingScroll = null; // сообщение, к которому прокрутить после открытия чата
let presenceRec = null;
let showArchived = false;
let S = {}; // настройки приложения (см. settings.js)
let bizLabel = '';

const avatarCache = new Map();   // jid -> data URL ('' = фото нет)
const avatarRequested = new Set();

const HEART = '❤️';
const QUICK_EMOJI = ['👍', HEART, '😂', '😮', '😢', '🙏'];
const MORE_EMOJI = '🔥 🎉 👏 😍 😘 🤔 😎 😅 🤣 😭 😡 🥰 🤝 💯 ✅ ❌ 👀 🙌 💪 🤗 😴 🤯 😱 🥳 😇 🙈 💔 👌 ✌️ 🤞 🎶 ⭐ 💥 🍀 🌹 😉 😊 😁 🤩 😋 😜 😬 🤪 😤 😳 🥺 😏 🙄 😒'.split(' ');

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const isGroup = (jid) => jid.endsWith('@g.us');
const hue = (s) => { let h = 0; for (const ch of String(s)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return h % 360; };

// ---------- время и размеры ----------
const sameDay = (a, b) => a.toDateString() === b.toDateString();
const fmtTime = (t) => t ? new Date(t).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }) : '';
const fmtDate = (t) => new Date(t).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
const pad = (n) => String(n).padStart(2, '0');
const fmtDur = (s) => `${Math.floor(s / 60)}:${pad(Math.round(s % 60))}`;
function fmtSize(b) {
  if (!b) return '';
  if (b < 1024) return b + ' Б';
  if (b < 1048576) return (b / 1024).toFixed(0) + ' КБ';
  return (b / 1048576).toFixed(1) + ' МБ';
}

function fmtListTime(t) {
  if (!t) return '';
  const d = new Date(t), now = new Date();
  if (sameDay(d, now)) return fmtTime(t);
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (sameDay(d, y)) return 'Вчера';
  if (now - d < 6 * 86400000) return d.toLocaleDateString('ru-RU', { weekday: 'short' });
  return d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: '2-digit' });
}

function fmtDay(t) {
  const d = new Date(t), now = new Date();
  if (sameDay(d, now)) return 'Сегодня';
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (sameDay(d, y)) return 'Вчера';
  return fmtDate(t);
}

// ---------- уведомления и диалоги ----------
let toastTimer;
function toast(text) {
  const el = $('toast');
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 4000);
}

let dlgResolve = null;
function closeDlg(value = null) {
  $('dlg').classList.remove('show');
  if (dlgResolve) { const r = dlgResolve; dlgResolve = null; r(value); }
}
function askDialog(title, text, buttons) {
  return new Promise((resolve) => {
    dlgResolve = resolve;
    $('dlgTitle').textContent = title;
    $('dlgText').textContent = text || '';
    const box = $('dlgActions');
    box.innerHTML = '';
    buttons.forEach((b) => {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'btn ' + (b.cls || 'ghost');
      el.textContent = b.label;
      el.onclick = () => closeDlg(b.value);
      box.appendChild(el);
    });
    $('dlg').classList.add('show');
  });
}
$('dlg').addEventListener('click', (e) => { if (e.target === $('dlg')) closeDlg(null); });

// ---------- аватарки ----------
const PERSON_SVG = '<svg viewBox="0 0 24 24" width="62%" height="62%" fill="currentColor"><path d="M12 12a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zm0 2c-3.6 0-8 1.8-8 5.2V21h16v-1.8c0-3.4-4.4-5.2-8-5.2z"/></svg>';
const GROUP_SVG = '<svg viewBox="0 0 24 24" width="62%" height="62%" fill="currentColor"><path d="M16 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM8 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm0 2c-2.3 0-7 1.2-7 3.5V19h14v-2.5C15 14.2 10.3 13 8 13zm8 0c-.3 0-.6 0-1 .1 1.2.9 2 2 2 3.4V19h6v-2.5c0-2.3-4.7-3.5-7-3.5z"/></svg>';

function initials(name) {
  const words = String(name).trim().split(/\s+/).filter(Boolean);
  const first = (w) => Array.from(w)[0] || '';
  return words.length > 1 ? first(words[0]) + first(words[1]) : first(words[0] || '');
}

function fallbackInner(jid, name) {
  const unnamed = !name || /^[\d+\s-]+$/.test(name);
  if (unnamed) return isGroup(jid) ? GROUP_SVG : PERSON_SVG;
  return `<span>${esc(initials(name))}</span>`;
}

function avatarInner(jid, name) {
  const url = avatarCache.get(jid);
  return url ? `<img src="${esc(url)}" alt="">` : fallbackInner(jid, name);
}

function avatarHtml(jid, name, cls = '') {
  return `<div class="avatar ${cls}" data-avjid="${esc(jid)}" style="--h:${hue(jid)}">${avatarInner(jid, name)}</div>`;
}

function applyAvatar(jid, url) {
  document.querySelectorAll('[data-avjid]').forEach((el) => {
    if (el.dataset.avjid === jid) el.innerHTML = `<img src="${esc(url)}" alt="">`;
  });
}

function ensureAvatar(jid) {
  if (!jid || avatarCache.has(jid) || avatarRequested.has(jid)) return;
  avatarRequested.add(jid);
  window.gw.avatar(jid).then((url) => {
    avatarCache.set(jid, url || '');
    if (url) applyAvatar(jid, url);
  }).catch(() => avatarRequested.delete(jid));
}

// после подключения повторяем запросы, которые раньше вернули пустоту из-за отсутствия связи
function resetEmptyAvatars() {
  for (const [jid, url] of [...avatarCache]) {
    if (!url) { avatarCache.delete(jid); avatarRequested.delete(jid); }
  }
}

// ---------- статус ----------
const STATUS_TEXT = {
  starting: 'запуск...',
  qr: 'ожидание входа',
  open: 'в сети',
  close: 'переподключение...',
  loggedOut: 'сессия завершена на телефоне',
};

function renderMe(me) {
  const el = $('meAvatar');
  if (me?.id) {
    ownJid = me.id.split(':')[0].split('@')[0] + '@s.whatsapp.net';
    el.dataset.avjid = ownJid;
    el.style.setProperty('--h', hue(ownJid));
    el.innerHTML = avatarInner(ownJid, me.name);
    ensureAvatar(ownJid);
  } else {
    el.innerHTML = PERSON_SVG;
  }
}

function showStatus(data) {
  connected = data.status === 'open';
  $('sendBtn').disabled = !connected;
  $('micBtn').disabled = !connected;
  $('statusText').textContent = STATUS_TEXT[data.status] || data.status;
  $('status').className = 'status ' + (connected ? 'ok' : data.status === 'loggedOut' ? 'bad' : '');

  const showQr = data.status === 'qr' && data.qr;
  $('qrbox').style.display = showQr ? 'flex' : 'none';
  if (showQr) $('qrimg').src = data.qr;
  $('empty').style.display = showQr || currentJid ? 'none' : 'flex';

  if (connected) {
    resetEmptyAvatars();
    renderMe(data.me);
    loadChats();
    if (currentJid && !isGroup(currentJid)) window.gw.presence(currentJid).then((r) => { presenceRec = r; renderSub(); });
  }
}

// ---------- список чатов ----------
async function loadChats() {
  chats = await window.gw.listChats();
  renderChats();
  if (currentJid) {
    const chat = chats.find((c) => c.jid === currentJid);
    if (chat) $('chatTitle').textContent = chat.name;
  }
}

function renderChats() {
  const q = query.trim().toLowerCase();
  const list = q
    ? chats.filter((c) => (c.name || '').toLowerCase().includes(q) || c.jid.includes(q) || (c.lastText || '').toLowerCase().includes(q))
    : chats.filter((c) => !!c.archived === showArchived);
  const archivedCount = chats.filter((c) => c.archived).length;
  const box = $('chats');
  const top = box.scrollTop;
  const archiveRow = q ? ''
    : showArchived ? '<div class="chat archive-row" data-archive="0"><div class="chat-body"><div class="row"><span class="name">← Назад к чатам</span></div></div></div>'
      : archivedCount ? `<div class="chat archive-row" data-archive="1"><div class="chat-body"><div class="row"><span class="name">Архивированные</span><span class="time">${archivedCount}</span></div></div></div>` : '';
  const now = Date.now();
  box.innerHTML = archiveRow + (list.map((c) => {
    const muted = c.mutedUntil > now;
    const icons = (c.favorite ? '♥' : '') + (muted ? '🔕' : '') + (c.pinned ? '📌' : '');
    const badge = c.unread ? `<span class="badge">${c.unread}</span>` : c.markedUnread ? '<span class="badge dot"></span>' : '';
    return `<div class="chat${c.jid === currentJid ? ' active' : ''}${c.unread || c.markedUnread ? ' unread' : ''}" data-jid="${esc(c.jid)}">`
      + avatarHtml(c.jid, c.name)
      + '<div class="chat-body">'
      + `<div class="row"><span class="name">${esc(c.name)}</span><span class="time">${fmtListTime(c.lastTime)}</span></div>`
      + `<div class="row"><span class="last">${c.lastFromMe && c.lastText ? 'Вы: ' : ''}${esc(c.lastText || '')}</span><span class="meta-icons">${icons}</span>${badge}</div>`
      + '</div></div>';
  }).join('')
    || (archiveRow ? '' : `<div class="empty-list">${q ? 'Ничего не найдено' : 'Пока нет чатов.<br>Новые сообщения появятся здесь.'}</div>`));
  box.scrollTop = top;
  list.slice(0, 80).forEach((c) => ensureAvatar(c.jid));
}

$('chats').addEventListener('click', (e) => {
  const ar = e.target.closest('.chat[data-archive]');
  if (ar) { showArchived = ar.dataset.archive === '1'; renderChats(); return; }
  const el = e.target.closest('.chat[data-jid]');
  if (el) openChat(el.dataset.jid);
});

// ---------- меню чата (ПКМ по списку) ----------
$('chats').addEventListener('contextmenu', (e) => {
  const el = e.target.closest('.chat[data-jid]');
  if (!el) return;
  e.preventDefault();
  showChatCtx(e.clientX, e.clientY, el.dataset.jid);
});

$('search').addEventListener('input', (e) => {
  query = e.target.value;
  renderChats();
});

// ---------- шапка открытого чата ----------
const chatNumber = (jid) => (jid.endsWith('@s.whatsapp.net') ? '+' + jid.split('@')[0] : '');

function fmtLastSeen(t) {
  const d = new Date(t), now = new Date();
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (sameDay(d, now)) return `сегодня в ${fmtTime(t)}`;
  if (sameDay(d, y)) return `вчера в ${fmtTime(t)}`;
  return `${d.toLocaleDateString('ru-RU')} в ${fmtTime(t)}`;
}

// строка присутствия: в сети / печатает / был(а) в сети
function presenceHtml(rec) {
  if (!rec?.p) return '';
  if (rec.p === 'composing') return '<span class="on">печатает…</span>';
  if (rec.p === 'recording') return '<span class="on">записывает аудио…</span>';
  if (rec.p === 'available' || rec.p === 'paused') return '<span class="on">в сети</span>';
  return rec.lastSeen ? `был(а) в сети ${fmtLastSeen(rec.lastSeen)}` : 'не в сети';
}

function renderSub() {
  if (!currentJid) return;
  const parts = [];
  if (isGroup(currentJid)) parts.push('группа');
  else {
    const p = presenceHtml(presenceRec);
    if (p) parts.push(p);
    const num = chatNumber(currentJid);
    if (num) parts.push(esc(num));
    if (bizLabel) parts.push(esc(bizLabel));
  }
  $('chatSub').innerHTML = parts.join(' · ');
}

// ---------- открытый чат ----------
async function openChat(jid) {
  if (recorder) stopRecording(false);
  exitSelect(true);
  clearReply();
  currentJid = jid;
  presenceRec = null;
  bizLabel = '';
  const chat = chats.find((c) => c.jid === jid);
  $('empty').style.display = 'none';
  $('qrbox').style.display = 'none';
  $('chatView').style.display = 'flex';
  $('chatTitle').textContent = chat ? chat.name : jid;
  renderSub();
  const head = $('headAvatar');
  head.dataset.avjid = jid;
  head.style.setProperty('--h', hue(jid));
  head.innerHTML = avatarInner(jid, chat?.name);
  ensureAvatar(jid);
  if (!isGroup(jid)) {
    window.gw.business(jid).then((b) => {
      if (b?.isBusiness && currentJid === jid) { bizLabel = 'Деловой аккаунт' + (b.category ? ' · ' + b.category : ''); renderSub(); }
    });
    window.gw.presence(jid).then((r) => { if (currentJid === jid) { presenceRec = r; renderSub(); } });
  }
  await loadMessages(true);
  await loadChats();
  $('text').focus();
}

// ---------- сообщения ----------
const URL_RE = /(https?:\/\/[^\s<]+)/g;
function linkify(text) {
  return esc(text).replace(URL_RE, (m) => {
    const trail = (m.match(/[.,;:!?)]+$/) || [''])[0];
    const url = trail ? m.slice(0, -trail.length) : m;
    return `<a href="${url}" target="_blank" rel="noreferrer noopener">${url}</a>${trail}`;
  });
}

// две серые галочки — отправлено/доставлено, две синие — прочитано
const TWO_TICKS = '<svg viewBox="0 0 20 11" width="20" height="11" fill="currentColor"><path d="M11.1 1.1 4.9 7.5 2.2 4.8 1.1 5.9l3.8 3.8 7.3-7.5z"/><path d="M15.2 1.1 8.9 7.5l-.6-.6-1.1 1.1 1.7 1.7 7.4-7.5z"/></svg>';

function tickHtml(m) {
  if (!m.fromMe) return '';
  const s = m.status || 2;
  const title = s >= 4 ? 'Прочитано' : s === 3 ? 'Доставлено' : 'Отправлено';
  return `<span class="ticks${s >= 4 ? ' read' : ''}" title="${title}">${TWO_TICKS}</span>`;
}

function mediaHtml(m) {
  const md = m.media;
  if (!md) return '';
  const id = esc(m.id);
  const dur = md.seconds ? fmtDur(md.seconds) : '';
  if (md.type === 'image' || md.type === 'video' || md.type === 'sticker') {
    const ratio = md.width && md.height ? ` style="aspect-ratio:${md.width} / ${md.height}"` : '';
    const inner = md.thumb ? `<img src="${esc(md.thumb)}" alt="">` : `<div class="ph">${md.type === 'video' ? '🎬' : '🖼️'}</div>`;
    return `<div class="media ${md.type}" data-act="open" data-id="${id}"${ratio}>${inner}`
      + (md.type === 'video' ? '<span class="play">▶</span>' : '')
      + (md.type === 'video' && dur ? `<span class="dur">${dur}</span>` : '') + '</div>';
  }
  if (md.type === 'audio') {
    return `<div class="audio" data-act="audio" data-id="${id}"><button class="abtn" type="button">▶</button>`
      + `<div class="alabel">${md.ptt ? 'Голосовое сообщение' : 'Аудио'}<small>${dur}</small></div></div>`;
  }
  return `<div class="doc" data-act="doc" data-id="${id}"><div class="dicon">📄</div>`
    + `<div class="dinfo"><div class="dname">${esc(md.fileName || 'Документ')}</div><small>${fmtSize(md.size)}</small></div></div>`;
}

function reactsHtml(m) {
  if (!m.reactions?.length) return '';
  return '<div class="reacts">' + m.reactions.map((r) =>
    `<span class="react${r.mine ? ' mine' : ''}" title="${esc(r.names.join(', '))}">${r.emoji}${r.count > 1 ? ' ' + r.count : ''}</span>`).join('') + '</div>';
}

function quoteHtml(q) {
  if (!q) return '';
  return `<div class="quote" data-act="quote" data-qid="${esc(q.id)}"><div class="qn">${esc(q.sender)}</div><div class="qt">${esc(q.text || '')}</div></div>`;
}

const msgText = (m) => (m.media ? m.caption : m.text);

async function loadMessages(forceBottom = false) {
  if (!currentJid) return;
  const jid = currentJid;
  const list = await window.gw.listMessages(jid);
  if (jid !== currentJid) return;
  curMsgs = list;
  const box = $('messages');
  const nearBottom = forceBottom || box.scrollHeight - box.scrollTop - box.clientHeight < 150;
  const group = isGroup(jid);
  msgById = new Map(list.map((m) => [m.id, m]));
  for (const id of [...selected]) if (!msgById.has(id)) selected.delete(id);

  let html = list.length ? '<button class="load-more" data-act="history" type="button">Обновить историю и вложения</button>' : '';
  let prev = null;
  for (const m of list) {
    const newDay = !prev || !sameDay(new Date(prev.time), new Date(m.time));
    if (newDay) html += `<div class="day"><span>${fmtDay(m.time)}</span></div>`;
    const who = m.senderJid || m.sender;
    const first = newDay || prev.fromMe !== m.fromMe || (group && (prev.senderJid || prev.sender) !== who);
    const showName = group && !m.fromMe && first;
    const text = msgText(m);
    const flags = (m.pinned ? '<span class="flag">📌</span>' : '') + (m.starred ? '<span class="flag">★</span>' : '');
    html += `<div class="msg ${m.fromMe ? 'out' : 'in'}${first ? ' first' : ''}${m.reactions?.length ? ' has-react' : ''}${selected.has(m.id) ? ' sel' : ''}" data-id="${esc(m.id)}">`
      + '<span class="chk"></span><div class="bubble">'
      + (showName ? `<div class="sender" style="color:hsl(${hue(who)} 65% 68%)">${esc(m.sender)}</div>` : '')
      + quoteHtml(m.quote)
      + mediaHtml(m)
      + (text ? `<div class="text${m.deleted ? ' deleted' : ''}">${linkify(text)}</div>` : '')
      + `<span class="meta${text ? '' : ' static'}">${flags}${fmtTime(m.time)}${tickHtml(m)}</span>`
      + reactsHtml(m)
      + '</div></div>';
    prev = m;
  }
  box.innerHTML = html;
  fillThumbs();
  renderPinBar();
  if (pendingScroll && msgById.has(pendingScroll)) {
    const id = pendingScroll;
    pendingScroll = null;
    scrollToMsg(id);
  } else if (nearBottom) {
    box.scrollTop = box.scrollHeight;
  }
}

// фото без миниатюры загружаем сами, чтобы не приходилось открывать его вручную
const thumbCache = new Map();
const thumbBusy = new Set();
async function fillThumbs() {
  if (S.autoPhotos === false) return;
  const holders = [...document.querySelectorAll('#messages .media.image, #messages .media.sticker')].slice(-20);
  const put = (id, url) => document.querySelectorAll('#messages .media').forEach((x) => {
    if (x.dataset.id !== id || x.dataset.full === '1') return;
    const img = x.querySelector('img');
    if (img) img.src = url; else if (x.querySelector('.ph')) x.querySelector('.ph').outerHTML = `<img src="${url}" alt="">`;
    x.dataset.full = '1';
  });
  for (const el of holders) {
    const id = el.dataset.id;
    if (thumbCache.has(id)) { put(id, thumbCache.get(id)); continue; }
    if (thumbBusy.has(id)) continue;
    thumbBusy.add(id);
    const jid = currentJid;
    const res = await window.gw.media(jid, id);
    thumbBusy.delete(id);
    if (res.error || !res.bytes || jid !== currentJid) continue;
    const url = URL.createObjectURL(new Blob([res.bytes], { type: res.mime }));
    thumbCache.set(id, url);
    if (thumbCache.size > 80) { const old = thumbCache.keys().next().value; URL.revokeObjectURL(thumbCache.get(old)); thumbCache.delete(old); }
    put(id, url);
  }
}

function scrollToMsg(id) {
  const el = [...document.querySelectorAll('#messages .msg')].find((x) => x.dataset.id === id);
  if (!el) return toast('Сообщение не найдено в загруженной истории');
  el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  el.classList.remove('flash');
  void el.offsetWidth;
  el.classList.add('flash');
}

function renderPinBar() {
  const bar = $('pinBar');
  const pinned = curMsgs.filter((m) => m.pinned).slice(-1)[0];
  if (!pinned) { bar.style.display = 'none'; return; }
  bar.style.display = 'flex';
  bar.dataset.id = pinned.id;
  bar.innerHTML = `<span>📌</span><div class="pt"><small>Закреплённое сообщение</small>${esc(pinned.text || '')}</div>`;
}
$('pinBar').addEventListener('click', () => scrollToMsg($('pinBar').dataset.id));

// ---------- ответ ----------
function setReply(id) {
  const m = msgById.get(id);
  if (!m) return;
  replyTo = id;
  const bar = $('replyBar');
  bar.style.display = 'flex';
  bar.innerHTML = `<div class="quote"><div class="qn">${esc(m.fromMe ? 'Вы' : m.sender)}</div><div class="qt">${esc(m.text || '')}</div></div>`
    + '<button class="icon-btn" id="replyX" type="button" title="Отменить ответ">✕</button>';
  $('replyX').onclick = clearReply;
  $('text').focus();
}

function clearReply() {
  replyTo = null;
  $('replyBar').style.display = 'none';
  $('replyBar').innerHTML = '';
}

// ---------- реакции и меню сообщения ----------
async function react(id, emoji) {
  const m = msgById.get(id);
  if (!m || !currentJid) return;
  const mine = m.reactions?.find((r) => r.mine)?.emoji;
  const res = await window.gw.react(currentJid, id, mine === emoji ? '' : emoji); // повторный выбор снимает реакцию
  if (res.error) toast(res.error);
  else loadMessages();
}

const ICON = {
  reply: 'M10 9V5l-7 7 7 7v-4.1c5 0 8.5 1.6 11 5.1-1-5-4-10-11-11z',
  copy: 'M16 1H4a2 2 0 0 0-2 2v14h2V3h12V1zm3 4H8a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2zm0 16H8V7h11v14z',
  forward: 'M14 9V5l7 7-7 7v-4.1c-5 0-8.5 1.6-11 5.1 1-5 4-10 11-11z',
  pin: 'M16 9V4h1V2H7v2h1v5c0 1.7-1.3 3-3 3v2h6v7h2v-7h6v-2c-1.7 0-3-1.3-3-3z',
  star: 'M12 17.3l6.2 3.7-1.6-7 5.4-4.7-7.2-.6L12 2 9.2 8.7 2 9.3l5.5 4.7-1.7 7z',
  select: 'M19 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2zm-9 14-5-5 1.4-1.4L10 14.2l7.6-7.6L19 8l-9 9z',
  report: 'M15 3H6c-.8 0-1.5.5-1.8 1.2l-3 7A2 2 0 0 0 1 12v2a2 2 0 0 0 2 2h6.3l-1 4.6v.3c0 .4.2.8.4 1.1L10 23l6.6-6.6c.3-.4.4-.8.4-1.4V5a2 2 0 0 0-2-2zm4 0v12h4V3h-4z',
  trash: 'M6 19a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z',
  archive: 'M20.54 5.23l-1.39-1.68C18.88 3.21 18.47 3 18 3H6c-.47 0-.88.21-1.16.55L3.46 5.23C3.17 5.57 3 6.02 3 6.5V19c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V6.5c0-.48-.17-.93-.46-1.27zM12 17.5L6.5 12H10v-2h4v2h3.5L12 17.5zM5.12 5l.81-1h12l.94 1H5.12z',
  mute: 'M20 18.69L7.84 6.14 5.27 3.49 4 4.76l2.8 2.8v.01c-.52.99-.8 2.16-.8 3.42v5l-2 2v1h13.73l2 2L21 19.72l-1-1.03zM12 22c1.11 0 2-.89 2-2h-4c0 1.11.89 2 2 2zm6-7.32V11c0-3.08-1.64-5.64-4.5-6.32V4c0-.83-.67-1.5-1.5-1.5s-1.5.67-1.5 1.5v.68c-.15.03-.29.08-.42.12L18 14.68z',
  unread: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zm0 5a3 3 0 1 1 0 6 3 3 0 0 1 0-6z',
  heart: 'M16.5 3c-1.74 0-3.41.81-4.5 2.09C10.91 3.81 9.24 3 7.5 3 4.42 3 2 5.42 2 8.5c0 3.78 3.4 6.86 8.55 11.54L12 21.35l1.45-1.32C18.6 15.36 22 12.28 22 8.5 22 5.42 19.58 3 16.5 3zm-4.4 15.55l-.1.1-.1-.1C7.14 14.24 4 11.39 4 8.5 4 6.5 5.5 5 7.5 5c1.54 0 3.04.99 3.57 2.36h1.87C13.46 5.99 14.96 5 16.5 5c2 0 3.5 1.5 3.5 3.5 0 2.89-3.14 5.74-7.9 10.05z',
  block: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM4 12c0-4.4 3.6-8 8-8 1.8 0 3.5.6 4.9 1.7L5.7 16.9A7.9 7.9 0 0 1 4 12zm8 8c-1.8 0-3.5-.6-4.9-1.7L18.3 7.1A7.9 7.9 0 0 1 20 12c0 4.4-3.6 8-8 8z',
  clear: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm5 11H7v-2h10v2z',
};
const icon = (k) => `<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="${ICON[k]}"/></svg>`;
const item = (act, ico, label) => `<div class="item" data-ctx="${act}">${icon(ico)}<span>${label}</span></div>`;

const ctx = $('ctx');
function hideCtx() { ctx.classList.remove('show'); }

function placeCtx(x, y) {
  ctx.style.left = Math.max(8, Math.min(x, innerWidth - ctx.offsetWidth - 8)) + 'px';
  ctx.style.top = Math.max(8, Math.min(y, innerHeight - ctx.offsetHeight - 8)) + 'px';
}

function showCtx(x, y, id) {
  const m = msgById.get(id);
  if (!m) return;
  const mine = m.reactions?.find((r) => r.mine)?.emoji;
  const emo = (e) => `<div class="emo${e === mine ? ' mine' : ''}" data-emoji="${e}">${e}</div>`;
  const canText = !!msgText(m) && !m.deleted;
  const items = [];
  if (!m.deleted) {
    items.push(item('reply', 'reply', 'Ответить'));
    if (canText) items.push(item('copy', 'copy', 'Копировать'));
    items.push(item('forward', 'forward', 'Переслать'));
    items.push(item('pin', 'pin', m.pinned ? 'Открепить' : 'Закрепить'));
    items.push(item('star', 'star', m.starred ? 'Убрать из «Избранных»' : 'В «Избранные»'));
    items.push('<div class="sep"></div>');
  }
  items.push(item('select', 'select', 'Выбрать'));
  items.push('<div class="sep"></div>');
  if (!m.fromMe && !isGroup(currentJid)) items.push(item('report', 'report', 'Пожаловаться'));
  items.push(item('delete', 'trash', 'Удалить'));
  ctx.innerHTML = `<div class="rx-bar">${QUICK_EMOJI.map(emo).join('')}<button class="rx-plus" type="button" data-plus="1">+</button></div>`
    + `<div class="rx-more">${MORE_EMOJI.map(emo).join('')}</div>`
    + `<div class="menu">${items.join('')}</div>`;
  ctx.dataset.id = id;
  ctx.dataset.mode = 'msg';
  ctx.classList.add('show');
  placeCtx(x, y);
}

function showChatCtx(x, y, jid) {
  const c = chats.find((k) => k.jid === jid);
  if (!c) return;
  const muted = c.mutedUntil > Date.now();
  const unread = c.unread || c.markedUnread;
  const items = [
    item('archive', 'archive', c.archived ? 'Вернуть из архива' : 'Архивировать чат'),
    item('mute', 'mute', muted ? 'Включить звук' : 'Без звука'),
    item('pin', 'pin', c.pinned ? 'Открепить чат' : 'Закрепить чат'),
    item('unread', 'unread', unread ? 'Пометить как прочитанное' : 'Пометить как непрочитанное'),
    item('favorite', 'heart', c.favorite ? 'Убрать из избранного' : 'Добавить в избранное'),
    '<div class="sep"></div>',
  ];
  if (!isGroup(jid)) items.push(item('block', 'block', 'Заблокировать'));
  items.push(item('clear', 'clear', 'Очистить чат'), item('delete', 'trash', 'Удалить чат'));
  ctx.innerHTML = `<div class="menu">${items.join('')}</div>`;
  ctx.dataset.mode = 'chat';
  ctx.dataset.chat = jid;
  ctx.classList.add('show');
  placeCtx(x, y);
}

async function chatAction(jid, action, value) {
  const res = await window.gw.chatAction(jid, action, value);
  if (res.error) toast(res.error);
  await loadChats();
  if (action === 'delete' && currentJid === jid) {
    currentJid = null;
    $('chatView').style.display = 'none';
    $('empty').style.display = 'flex';
  } else if (action === 'clear' && currentJid === jid) loadMessages();
}

async function handleChatCtx(act) {
  const jid = ctx.dataset.chat;
  const c = chats.find((k) => k.jid === jid);
  if (!c) return;
  switch (act) {
    case 'archive': return chatAction(jid, 'archive', !c.archived);
    case 'mute': {
      if (c.mutedUntil > Date.now()) return chatAction(jid, 'mute', 0);
      const H = 3600000;
      const v = await askDialog('Отключить звук', 'Уведомления из этого чата не будут приходить.', [
        { label: '8 часов', value: 8 * H, cls: 'primary' }, { label: '1 неделя', value: 168 * H, cls: 'ghost' },
        { label: 'Всегда', value: 100 * 365 * 24 * H, cls: 'ghost' }, { label: 'Отмена', value: null }]);
      return v ? chatAction(jid, 'mute', v) : undefined;
    }
    case 'pin': return chatAction(jid, 'pin', !c.pinned);
    case 'unread': return chatAction(jid, 'unread', !(c.unread || c.markedUnread));
    case 'favorite': return chatAction(jid, 'favorite', !c.favorite);
    case 'block': {
      const v = await askDialog('Заблокировать контакт?', `${c.name} больше не сможет писать и звонить вам.`,
        [{ label: 'Заблокировать', value: 'ok', cls: 'danger' }, { label: 'Отмена', value: null }]);
      if (v) { const r = await window.gw.chatAction(jid, 'block', true); toast(r.error || 'Контакт заблокирован'); }
      return;
    }
    case 'clear': {
      const v = await askDialog('Очистить чат?', 'Все сообщения в этом чате будут удалены.',
        [{ label: 'Очистить', value: 'ok', cls: 'danger' }, { label: 'Отмена', value: null }]);
      return v ? chatAction(jid, 'clear') : undefined;
    }
    case 'delete': {
      const v = await askDialog('Удалить чат?', 'Чат и его переписка будут удалены.',
        [{ label: 'Удалить чат', value: 'ok', cls: 'danger' }, { label: 'Отмена', value: null }]);
      return v ? chatAction(jid, 'delete') : undefined;
    }
  }
}

ctx.addEventListener('click', async (e) => {
  if (ctx.dataset.mode === 'chat') {
    const it = e.target.closest('[data-ctx]');
    if (!it) return;
    hideCtx();
    return handleChatCtx(it.dataset.ctx);
  }
  const id = ctx.dataset.id;
  if (e.target.closest('[data-plus]')) {
    ctx.querySelector('.rx-more').classList.toggle('show');
    placeCtx(parseFloat(ctx.style.left), parseFloat(ctx.style.top));
    return;
  }
  const emo = e.target.closest('[data-emoji]');
  const it = e.target.closest('[data-ctx]');
  if (!emo && !it) return;
  hideCtx();
  if (emo) return react(id, emo.dataset.emoji);
  const m = msgById.get(id);
  switch (it.dataset.ctx) {
    case 'reply': setReply(id); break;
    case 'copy': navigator.clipboard.writeText(msgText(m)).then(() => toast('Текст скопирован')); break;
    case 'forward': openPicker([id]); break;
    case 'pin': {
      const res = await window.gw.pin(currentJid, id, !m.pinned);
      if (res.error) toast(res.error); else loadMessages();
      break;
    }
    case 'star': {
      const res = await window.gw.star(currentJid, id, !m.starred);
      if (res.error) toast(res.error); else loadMessages();
      break;
    }
    case 'select': enterSelect(id); break;
    case 'report': reportMessage(); break;
    case 'delete': confirmDelete([id]); break;
  }
});
document.addEventListener('mousedown', (e) => { if (!e.target.closest('#ctx')) hideCtx(); });
window.addEventListener('blur', hideCtx);
$('messages').addEventListener('scroll', hideCtx);

async function reportMessage() {
  const choice = await askDialog('Пожаловаться на сообщение?',
    'WhatsApp не принимает жалобы от сторонних клиентов. Вы можете заблокировать этот контакт: он больше не сможет вам писать.',
    [{ label: 'Заблокировать контакт', value: 'block', cls: 'danger' }, { label: 'Отмена', value: null }]);
  if (choice !== 'block') return;
  const res = await window.gw.block(currentJid);
  toast(res.error || 'Контакт заблокирован');
}

async function confirmDelete(ids) {
  const msgs = ids.map((id) => msgById.get(id)).filter(Boolean);
  if (!msgs.length) return;
  const allMine = msgs.every((m) => m.fromMe && !m.deleted);
  const title = msgs.length > 1 ? `Удалить сообщения (${msgs.length})?` : 'Удалить сообщение?';
  const buttons = [];
  if (allMine) buttons.push({ label: 'Удалить у всех', value: 'all', cls: 'danger' });
  buttons.push({ label: 'Удалить у меня', value: 'me', cls: allMine ? 'ghost' : 'danger' }, { label: 'Отмена', value: null });
  const choice = await askDialog(title, allMine ? 'Сообщения можно удалить у всех, если с момента отправки прошло не слишком много времени.' : '', buttons);
  if (!choice) return;
  const res = await window.gw.deleteMessages(currentJid, ids, choice === 'all');
  if (res.error) return toast(res.error);
  exitSelect();
  await loadMessages();
  loadChats();
}

// ---------- выбор нескольких сообщений ----------
function updateSelBar() {
  $('selCount').textContent = `Выбрано: ${selected.size}`;
  if (selecting && selected.size === 0) exitSelect();
}

function enterSelect(id) {
  selecting = true;
  selected = new Set([id]);
  document.body.classList.add('selecting');
  $('chatHead').style.display = 'none';
  $('selBar').style.display = 'flex';
  updateSelBar();
  loadMessages();
}

function exitSelect(silent = false) {
  if (!selecting && !silent) return;
  selecting = false;
  selected = new Set();
  document.body.classList.remove('selecting');
  $('chatHead').style.display = 'flex';
  $('selBar').style.display = 'none';
  if (!silent) loadMessages();
}

const selectedIds = () => curMsgs.filter((m) => selected.has(m.id)).map((m) => m.id);
$('selCancel').addEventListener('click', () => exitSelect());
$('selCopy').addEventListener('click', () => {
  const text = curMsgs.filter((m) => selected.has(m.id)).map(msgText).filter(Boolean).join('\n');
  if (text) navigator.clipboard.writeText(text).then(() => toast('Текст скопирован'));
  else toast('В выбранных сообщениях нет текста');
});
$('selForward').addEventListener('click', () => openPicker(selectedIds()));
$('selDelete').addEventListener('click', () => confirmDelete(selectedIds()));

// ---------- пересылка ----------
let pickerIds = [];
function renderPicker() {
  const q = $('pickerSearch').value.trim().toLowerCase();
  const list = chats.filter((c) => !q || (c.name || '').toLowerCase().includes(q));
  $('pickerList').innerHTML = list.map((c) => `<div class="listrow" data-to="${esc(c.jid)}">${avatarHtml(c.jid, c.name, 'xs')}<span class="grow">${esc(c.name)}</span></div>`).join('')
    || '<div class="sub">Ничего не найдено</div>';
  list.slice(0, 40).forEach((c) => ensureAvatar(c.jid));
}

function openPicker(ids) {
  pickerIds = ids;
  $('pickerSearch').value = '';
  renderPicker();
  $('picker').classList.add('show');
  $('pickerSearch').focus();
}
const closePicker = () => $('picker').classList.remove('show');
$('pickerClose').addEventListener('click', closePicker);
$('picker').addEventListener('click', (e) => { if (e.target === $('picker')) closePicker(); });
$('pickerSearch').addEventListener('input', renderPicker);
$('pickerList').addEventListener('click', async (e) => {
  const row = e.target.closest('[data-to]');
  if (!row) return;
  closePicker();
  const res = await window.gw.forward(currentJid, pickerIds, row.dataset.to);
  toast(res.error || 'Переслано');
  exitSelect();
});

// ---------- избранные сообщения ----------
async function openStarred() {
  $('modal').classList.add('show');
  profileTarget = undefined;
  const body = $('modalBody');
  body.innerHTML = '<div class="loading">Загрузка…</div>';
  const list = await window.gw.starred();
  body.innerHTML = '<div class="pname" style="margin-bottom:12px">Избранные сообщения</div>'
    + (list.length
      ? list.map((s) => `<div class="listrow" data-chat="${esc(s.jid)}" data-msg="${esc(s.id)}">${avatarHtml(s.jid, s.chatName, 'xs')}`
        + `<span class="grow"><b>${esc(s.chatName)}</b><br><small>${esc((s.fromMe ? 'Вы' : s.sender) + ': ' + s.text)}</small></span><small>${fmtListTime(s.time)}</small></div>`).join('')
      : '<div class="sub">Пока пусто. Нажмите правой кнопкой по сообщению и выберите «В Избранные».</div>');
  list.slice(0, 30).forEach((s) => ensureAvatar(s.jid));
  body.onclick = (e) => {
    const row = e.target.closest('[data-chat]');
    if (!row) return;
    closeProfile();
    pendingScroll = row.dataset.msg;
    openChat(row.dataset.chat);
  };
}
$('starBtn').addEventListener('click', openStarred);

// ---------- действия в ленте ----------
let clickTimer = null;
const msgBox = $('messages');

// двойной клик не выделяет слово, а ставит сердечко
msgBox.addEventListener('mousedown', (e) => {
  if (e.detail > 1 && e.target.closest('.bubble') && S.dblAction !== 'none') e.preventDefault();
});

msgBox.addEventListener('dblclick', (e) => {
  const msg = e.target.closest('.msg');
  if (!msg || !e.target.closest('.bubble') || selecting) return;
  clearTimeout(clickTimer);
  getSelection()?.removeAllRanges();
  const act = S.dblAction || 'react';
  if (act === 'react') react(msg.dataset.id, S.dblEmoji || HEART);
  else if (act === 'reply') setReply(msg.dataset.id);
});

msgBox.addEventListener('contextmenu', (e) => {
  const msg = e.target.closest('.msg');
  if (!msg || !e.target.closest('.bubble') || selecting) return;
  e.preventDefault();
  showCtx(e.clientX, e.clientY, msg.dataset.id);
});

msgBox.addEventListener('click', (e) => {
  if (selecting) {
    const msg = e.target.closest('.msg');
    if (!msg) return;
    const id = msg.dataset.id;
    if (selected.has(id)) selected.delete(id); else selected.add(id);
    msg.classList.toggle('sel', selected.has(id));
    updateSelBar();
    return;
  }
  const el = e.target.closest('[data-act]');
  if (!el || e.target.closest('a')) return;
  const act = el.dataset.act;
  if (act === 'history') return requestHistory();
  if (act === 'quote') return scrollToMsg(el.dataset.qid);
  const id = el.dataset.id;
  // небольшая задержка, чтобы двойной клик (сердечко) не открывал вложение
  clearTimeout(clickTimer);
  clickTimer = setTimeout(() => {
    if (act === 'open') openMedia(currentJid, id);
    else if (act === 'audio') playAudio(el, currentJid, id);
    else if (act === 'doc') saveDoc(currentJid, id);
  }, 250);
});

async function requestHistory() {
  const res = await window.gw.loadHistory(currentJid);
  toast(res.error || 'Запрошено у телефона: история и вложения обновятся в течение минуты');
}

// ---------- просмотр вложений ----------
let lbToken = 0;
let lbUrl = null;

function closeLightbox() {
  lbToken++;
  $('lightbox').classList.remove('show');
  $('lbBody').innerHTML = '';
  if (lbUrl) { URL.revokeObjectURL(lbUrl); lbUrl = null; }
}

async function openMedia(jid, id, thumbOverride) {
  const m = msgById.get(id);
  const type = m?.media?.type || 'image';
  const thumb = thumbOverride || m?.media?.thumb || '';
  const token = ++lbToken;
  $('lightbox').classList.add('show');
  $('lbBody').innerHTML = (thumb ? `<img class="lb-thumb" src="${esc(thumb)}" alt="">` : '') + '<div class="lb-load">Загрузка…</div>';
  const res = await window.gw.media(jid, id);
  if (token !== lbToken) return; // уже закрыли
  if (res.error) { $('lbBody').innerHTML = `${thumb ? `<img src="${esc(thumb)}" alt="">` : ''}<div class="lb-load">${esc(res.error)}</div>`; return; }
  if (res.saved) { closeLightbox(); toast('Сохранено: ' + res.saved); return; }
  lbUrl = URL.createObjectURL(new Blob([res.bytes], { type: res.mime }));
  $('lbBody').innerHTML = type === 'video' ? `<video src="${lbUrl}" controls autoplay></video>` : `<img src="${lbUrl}" alt="">`;
}

async function playAudio(el, jid, id) {
  if (el.querySelector('audio')) return;
  const label = el.querySelector('.alabel');
  label.firstChild.textContent = 'Загрузка… ';
  const res = await window.gw.media(jid, id);
  if (res.error) { label.firstChild.textContent = 'Аудио'; toast(res.error); return; }
  const url = URL.createObjectURL(new Blob([res.bytes], { type: res.mime }));
  el.innerHTML = `<audio controls autoplay src="${url}"></audio>`;
  if (S.speakerId) el.querySelector('audio').setSinkId?.(S.speakerId).catch(() => {});
}

async function saveDoc(jid, id) {
  const res = await window.gw.media(jid, id);
  toast(res.error || 'Файл сохранён в «Загрузки»');
}

$('lbClose').addEventListener('click', closeLightbox);
$('lightbox').addEventListener('click', (e) => { if (e.target === $('lightbox') || e.target === $('lbBody')) closeLightbox(); });

// ---------- отправка ----------
const textArea = $('text');

function autoGrow() {
  textArea.style.height = 'auto';
  textArea.style.height = Math.min(textArea.scrollHeight, 140) + 'px';
}
const syncComposer = () => $('sendForm').classList.toggle('empty', !textArea.value.trim());
const EMOJI_MAP = { ':)': '🙂', ':-)': '🙂', ':D': '😃', ':(': '🙁', ';)': '😉', ':P': '😛', '<3': '❤️', ':O': '😮' };
textArea.addEventListener('input', () => {
  if (S.emojiReplace !== false) {
    const m = textArea.value.match(/(^|\s)(:\)|:-\)|:D|:\(|;\)|:P|<3|:O) $/);
    if (m) textArea.value = textArea.value.slice(0, textArea.value.length - m[2].length - 1) + EMOJI_MAP[m[2]] + ' ';
  }
  autoGrow(); syncComposer();
});
textArea.addEventListener('keydown', (e) => {
  const wantSend = S.enterSends === false ? e.ctrlKey : !e.shiftKey;
  if (e.key === 'Enter' && wantSend && !e.isComposing) {
    e.preventDefault();
    $('sendForm').requestSubmit();
  }
});

$('sendForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = textArea.value.trim();
  if (!text || !currentJid) return;
  textArea.value = '';
  autoGrow();
  syncComposer();
  const quoteId = replyTo;
  clearReply();
  const res = await window.gw.send(currentJid, text, quoteId);
  if (res.error) toast(res.error);
  await loadMessages(true);
  loadChats();
});

// ---------- вложения ----------
$('attachBtn').addEventListener('click', async () => {
  if (!currentJid || !connected) return toast('Нет подключения к WhatsApp');
  const caption = textArea.value.trim();
  const res = await window.gw.attach(currentJid, caption);
  if (res.canceled) return;
  if (res.error) return toast(res.error);
  if (caption) { textArea.value = ''; autoGrow(); syncComposer(); }
  toast(res.count > 1 ? `Отправлено файлов: ${res.count}` : 'Файл отправлен');
  await loadMessages(true);
  loadChats();
});

// ---------- вставка из буфера обмена (Ctrl+V) ----------
document.addEventListener('paste', async (e) => {
  const files = [...(e.clipboardData?.files || [])];
  if (!files.length || !currentJid || recorder) return;
  const target = e.target;
  if (target.closest?.('#modal, #picker, #dlg')) return;
  e.preventDefault();
  if (!connected) return toast('Нет подключения к WhatsApp');
  const names = files.map((f, i) => f.name || `image${i ? i + 1 : ''}.png`);
  const choice = await askDialog(files.length > 1 ? `Отправить файлы (${files.length})?` : 'Отправить файл?',
    names.join(', ') + (textArea.value.trim() ? '\nПодпись: ' + textArea.value.trim() : ''),
    [{ label: 'Отправить', value: 'ok', cls: 'primary' }, { label: 'Отмена', value: null }]);
  if (choice !== 'ok') return;
  const caption = textArea.value.trim();
  const payload = await Promise.all(files.map(async (f, i) => ({ name: names[i], bytes: new Uint8Array(await f.arrayBuffer()) })));
  const res = await window.gw.sendBytes(currentJid, payload, caption);
  if (res.error) return toast(res.error);
  if (caption) { textArea.value = ''; autoGrow(); syncComposer(); }
  await loadMessages(true);
  loadChats();
});

// ---------- звонки ----------
async function callDialog(kind) {
  const v = await askDialog(kind === 'video' ? 'Видеозвонок' : 'Звонок',
    'Голосовая связь WhatsApp закрыта для сторонних клиентов: ни одна открытая библиотека не умеет начинать звонок. Здесь можно создать ссылку на звонок и отправить её в чат: собеседник присоединится по ней в WhatsApp. Либо откройте чат в обычном приложении.',
    [{ label: 'Отправить ссылку на звонок', value: 'link', cls: 'primary' }, { label: 'Открыть в WhatsApp', value: 'open', cls: 'ghost' }, { label: 'Закрыть', value: null }]);
  if (v === 'link') {
    const r = await window.gw.callLink(currentJid, kind);
    toast(r.error || 'Ссылка на звонок отправлена в чат');
    if (!r.error) { await loadMessages(true); loadChats(); }
    return;
  }
  if (v !== 'open') return;
  const r = await window.gw.openOfficial(currentJid);
  if (r.error) toast(r.error);
}
$('callBtn').addEventListener('click', (e) => { e.stopPropagation(); callDialog('audio'); });
$('videoBtn').addEventListener('click', (e) => { e.stopPropagation(); callDialog('video'); });

// ---------- голосовые сообщения ----------
// Пишем звук микрофона, кодируем в Opus (WebCodecs) и упаковываем в Ogg, как ждёт WhatsApp
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let r = i << 24;
    for (let j = 0; j < 8; j++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1;
    t[i] = r >>> 0;
  }
  return t;
})();
function oggCrc(buf) {
  let c = 0;
  for (let i = 0; i < buf.length; i++) c = ((c << 8) ^ CRC_TABLE[((c >>> 24) ^ buf[i]) & 255]) >>> 0;
  return c;
}
function concatBytes(list) {
  const out = new Uint8Array(list.reduce((n, b) => n + b.length, 0));
  let o = 0;
  for (const b of list) { out.set(b, o); o += b.length; }
  return out;
}
function oggPage(packets, flag, granule, serial, seq) {
  const segs = [];
  for (const p of packets) {
    let n = p.length;
    while (n >= 255) { segs.push(255); n -= 255; }
    segs.push(n);
  }
  const head = new Uint8Array(27 + segs.length);
  const dv = new DataView(head.buffer);
  head.set([0x4f, 0x67, 0x67, 0x53, 0, flag]);
  dv.setBigUint64(6, BigInt(granule), true);
  dv.setUint32(14, serial, true);
  dv.setUint32(18, seq, true);
  head[26] = segs.length;
  head.set(segs, 27);
  const all = concatBytes([head, ...packets]);
  new DataView(all.buffer).setUint32(22, oggCrc(all), true);
  return all;
}
function buildOgg(packets, durations, channels, sampleRate, description) {
  const enc = new TextEncoder();
  let opusHead = description && description.length >= 19 ? description : null;
  if (!opusHead) {
    opusHead = new Uint8Array(19);
    opusHead.set(enc.encode('OpusHead'));
    opusHead[8] = 1;
    opusHead[9] = channels;
    new DataView(opusHead.buffer).setUint16(10, 312, true);
    new DataView(opusHead.buffer).setUint32(12, sampleRate, true);
  }
  const vendor = enc.encode('GWhatsApp');
  const tags = new Uint8Array(8 + 4 + vendor.length + 4);
  tags.set(enc.encode('OpusTags'));
  new DataView(tags.buffer).setUint32(8, vendor.length, true);
  tags.set(vendor, 12);
  const serial = (Math.random() * 0xffffffff) >>> 0;
  const pages = [oggPage([opusHead], 2, 0, serial, 0), oggPage([tags], 0, 0, serial, 1)];
  let seq = 2, granule = 0;
  for (let i = 0; i < packets.length; i += 40) {
    const chunk = packets.slice(i, i + 40);
    for (let j = i; j < i + chunk.length; j++) granule += durations[j];
    const last = i + 40 >= packets.length;
    pages.push(oggPage(chunk, last ? 4 : 0, granule, serial, seq++));
  }
  return { bytes: concatBytes(pages), seconds: granule / 48000 };
}

let recorder = null;
let recTimer = null;

async function startRecording() {
  if (!currentJid || !connected) return;
  if (!window.AudioEncoder || !window.MediaStreamTrackProcessor) return toast('Запись звука не поддерживается в этой версии Electron');
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, ...(S.micId ? { deviceId: { exact: S.micId } } : {}) } });
  } catch {
    return toast('Нет доступа к микрофону. Разрешите его в настройках Windows (Конфиденциальность → Микрофон).');
  }
  const track = stream.getAudioTracks()[0];
  const packets = [], durations = [];
  let description = null, channels = 1, rate = 48000, encoder = null, stopped = false;
  const reader = new MediaStreamTrackProcessor({ track }).readable.getReader();
  const pump = (async () => {
    while (!stopped) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;
      if (!encoder) {
        channels = value.numberOfChannels;
        rate = value.sampleRate;
        encoder = new AudioEncoder({
          output: (chunk, meta) => {
            if (meta?.decoderConfig?.description && !description) description = new Uint8Array(meta.decoderConfig.description);
            const b = new Uint8Array(chunk.byteLength);
            chunk.copyTo(b);
            packets.push(b);
            durations.push(Math.round((chunk.duration || 20000) / 1e6 * 48000));
          },
          error: (err) => console.error('opus', err),
        });
        encoder.configure({ codec: 'opus', sampleRate: rate, numberOfChannels: channels, bitrate: 32000 });
      }
      encoder.encode(value);
      value.close();
    }
  })();
  const startedAt = Date.now();
  recorder = {
    async finish() {
      stopped = true;
      track.stop();
      stream.getTracks().forEach((t) => t.stop());
      try { await reader.cancel(); } catch {}
      await pump.catch(() => {});
      if (encoder) { try { await encoder.flush(); } catch {} encoder.close(); }
      return packets.length ? buildOgg(packets, durations, channels, rate, description) : null;
    },
    elapsed: () => (Date.now() - startedAt) / 1000,
  };
  $('sendForm').classList.add('recording');
  $('recTime').textContent = '0:00';
  recTimer = setInterval(() => { $('recTime').textContent = fmtDur(recorder.elapsed()); }, 250);
}

function endRecordingUi() {
  clearInterval(recTimer);
  $('sendForm').classList.remove('recording');
}

async function stopRecording(send) {
  if (!recorder) return;
  const r = recorder;
  recorder = null;
  endRecordingUi();
  const ogg = await r.finish();
  if (!send) return;
  if (!ogg || ogg.seconds < 0.5) return toast('Слишком короткая запись');
  const res = await window.gw.voice(currentJid, ogg.bytes, ogg.seconds);
  if (res.error) return toast(res.error);
  await loadMessages(true);
  loadChats();
}

$('micBtn').addEventListener('click', () => (recorder ? stopRecording(true) : startRecording()));
$('recCancel').addEventListener('click', () => stopRecording(false));

// ---------- профиль ----------
const DAYS = { mon: 'Понедельник', tue: 'Вторник', wed: 'Среда', thu: 'Четверг', fri: 'Пятница', sat: 'Суббота', sun: 'Воскресенье' };
const minutes = (n) => `${pad(Math.floor(n / 60))}:${pad(n % 60)}`;

function hoursText(h) {
  if (h.mode === 'open_24h') return 'круглосуточно';
  if (h.mode === 'appointment_only') return 'по записи';
  if (h.mode === 'specific_hours' && h.open_time != null) return `${minutes(h.open_time)} – ${minutes(h.close_time ?? 0)}`;
  return 'закрыто';
}

function businessHtml(b) {
  const rows = [];
  if (b.description) rows.push(`<div class="value">${linkify(b.description)}</div>`);
  const kv = (k, v) => `<div class="kv"><span>${k}</span><span>${v}</span></div>`;
  if (b.category) rows.push(kv('Категория', esc(b.category)));
  if (b.website?.length) rows.push(kv('Сайт', b.website.map((w) => linkify(w)).join('<br>')));
  if (b.email) rows.push(kv('Эл. почта', esc(b.email)));
  if (b.address) rows.push(kv('Адрес', esc(b.address)));
  const hours = (b.hours || []).filter((h) => DAYS[h.day_of_week]);
  if (hours.length) {
    rows.push('<div class="sub" style="margin-top:8px">Часы работы' + (b.timezone ? ` (${esc(b.timezone)})` : '') + '</div>'
      + hours.map((h) => kv(DAYS[h.day_of_week], hoursText(h))).join(''));
  }
  return `<div class="section"><div class="label">Деловой аккаунт</div>${rows.join('')}</div>`;
}

function groupHtml(g) {
  let html = '';
  if (g.description) html += `<div class="section"><div class="label">Описание группы</div><div class="value">${linkify(g.description)}</div></div>`;
  const info = [];
  if (g.created) info.push(`<div class="kv"><span>Создана</span><span>${fmtDate(g.created)}</span></div>`);
  if (g.owner) info.push(`<div class="kv"><span>Создатель</span><span>${esc(g.owner)}</span></div>`);
  if (info.length) html += `<div class="section">${info.join('')}</div>`;
  html += `<div class="section"><div class="label">Участники: ${g.total}</div><div class="people">`
    + g.participants.map((p) => `<div class="person">${avatarHtml(p.jid, p.name, 'xs')}<span class="pn">${esc(p.name)}</span>`
      + (p.admin ? `<span class="tag">${p.admin === 'superadmin' ? 'создатель' : 'админ'}</span>` : '') + '</div>').join('')
    + '</div></div>';
  return html;
}

function galleryHtml(g) {
  const c = g.counts;
  const tabs = [
    ['media', `Медиа ${c.image + c.video}`],
    ['docs', `Файлы ${c.document}`],
    ['links', `Ссылки ${c.links}`],
  ];
  const extra = c.audio ? `<div class="sub" style="margin-top:8px">Голосовых и аудио: ${c.audio}</div>` : '';
  return '<div class="section"><div class="tabs">'
    + tabs.map(([k, t], i) => `<div class="tab${i === 0 ? ' active' : ''}" data-tab="${k}">${t}</div>`).join('')
    + '</div><div id="galleryBody"></div>' + extra
    + '<div class="hint">Показаны вложения из загруженной переписки. Чтобы увидеть больше, откройте чат и нажмите «Обновить историю и вложения».</div></div>';
}

function fillGallery(g, tab, jid) {
  const body = $('galleryBody');
  if (!body) return;
  if (tab === 'media') {
    body.innerHTML = g.media.length
      ? '<div class="grid3">' + g.media.map((x) => `<div class="gthumb" data-gid="${esc(x.id)}">`
        + (x.thumb ? `<img src="${esc(x.thumb)}" alt="">` : '<div class="ph" style="text-align:center;padding-top:30%">🖼️</div>')
        + (x.type === 'video' ? `<span class="vbadge">▶ ${x.seconds ? fmtDur(x.seconds) : ''}</span>` : '') + '</div>').join('') + '</div>'
      : '<div class="sub">Пока нет фото и видео</div>';
  } else if (tab === 'docs') {
    body.innerHTML = g.docs.length
      ? g.docs.map((d) => `<div class="listrow" data-doc="${esc(d.id)}"><span>📄</span><span class="grow">${esc(d.name)}</span><small>${fmtSize(d.size)}</small></div>`).join('')
      : '<div class="sub">Пока нет файлов</div>';
  } else {
    body.innerHTML = g.links.length
      ? g.links.map((l) => `<div class="listrow"><span>🔗</span><span class="grow value">${linkify(l.url)}</span></div>`).join('')
      : '<div class="sub">Пока нет ссылок</div>';
  }
  body.onclick = (e) => {
    const th = e.target.closest('[data-gid]');
    const doc = e.target.closest('[data-doc]');
    if (th) {
      const it = g.media.find((x) => x.id === th.dataset.gid);
      msgById.set(it.id, msgById.get(it.id) || { media: { type: it.type, thumb: it.thumb } });
      openMedia(jid, it.id, it.thumb);
    } else if (doc) saveDoc(jid, doc.dataset.doc);
  };
}

function showEditName(p) {
  const box = $('editBox');
  box.innerHTML = `<div class="edit"><input id="nameInput" maxlength="60" value="${esc(p.isMe ? p.name : (p.alias || p.name))}">`
    + '<button class="btn small" id="nameSave" type="button">Сохранить</button><button class="btn small ghost" id="nameCancel" type="button">Отмена</button></div>'
    + `<div class="hint">${p.isMe ? 'Это ваше имя в WhatsApp, его видят другие.' : 'Имя видно только вам. Пустое поле вернёт настоящее имя.'}</div>`;
  const input = $('nameInput');
  input.focus();
  input.select();
  const save = async () => {
    const res = await window.gw.rename(p.isMe ? null : p.jid, input.value);
    if (res.error) return toast(res.error);
    toast('Имя сохранено');
    await loadChats();
    openProfile(profileTarget);
  };
  $('nameSave').onclick = save;
  $('nameCancel').onclick = () => { box.innerHTML = ''; };
  input.onkeydown = (e) => { if (e.key === 'Enter') save(); else if (e.key === 'Escape') { e.stopPropagation(); box.innerHTML = ''; } };
}

function renderProfile(p) {
  const number = p.number ? '+' + p.number : (p.isGroup ? '' : 'Номер скрыт WhatsApp');
  const inner = p.avatar ? `<img src="${esc(p.avatar)}" alt="">` : fallbackInner(p.jid, p.name);
  let html = `<div class="avatar big" style="--h:${hue(p.jid)}">${inner}</div>`
    + `<div class="pname-row"><span class="pname">${esc(p.name)}${p.isMe ? ' (вы)' : ''}</span>`
    + '<button class="icon-btn" id="editName" type="button" title="Изменить имя">✎</button></div>'
    + '<div id="editBox"></div>'
    + (p.alias && p.realName ? `<div class="pnum">Настоящее имя: ${esc(p.realName)}</div>` : '')
    + (number ? `<div class="pnum">${esc(number)}</div>` : '')
    + (p.isGroup ? '<div class="pnum">Группа</div>' : '')
    + (p.business ? `<div class="biz-badge">Деловой аккаунт${p.business.category ? ' · ' + esc(p.business.category) : ''}</div>` : '');
  if (p.about) {
    html += `<div class="section"><div class="label">О себе</div><div class="value">${linkify(p.about)}</div>`
      + (p.aboutSetAt ? `<div class="sub">обновлено ${fmtDate(p.aboutSetAt)}</div>` : '') + '</div>';
  }
  if (p.business) html += businessHtml(p.business);
  if (p.group) html += groupHtml(p.group);
  if (p.gallery) html += galleryHtml(p.gallery);
  $('modalBody').innerHTML = html;
  $('modalBody').onclick = null;

  $('editName').onclick = () => showEditName(p);
  if (p.gallery) {
    fillGallery(p.gallery, 'media', p.jid);
    document.querySelectorAll('.tab').forEach((tab) => {
      tab.onclick = () => {
        document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t === tab));
        fillGallery(p.gallery, tab.dataset.tab, p.jid);
      };
    });
  }
  if (p.group) p.group.participants.slice(0, 30).forEach((x) => ensureAvatar(x.jid));
}

async function openProfile(jid) {
  profileTarget = jid;
  $('modal').classList.add('show');
  $('modalBody').innerHTML = '<div class="loading">Загрузка профиля…</div>';
  const p = await window.gw.profile(jid);
  if (profileTarget !== jid) return;
  if (p.error) { $('modalBody').innerHTML = `<div class="loading">${esc(p.error)}</div>`; return; }
  renderProfile(p);
}

function closeProfile() {
  profileTarget = undefined;
  $('modal').classList.remove('show');
}
$('modalClose').addEventListener('click', closeProfile);
$('modal').addEventListener('click', (e) => { if (e.target === $('modal')) closeProfile(); });
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (['dlg', 'picker', 'lightbox', 'modal', 'ctx'].some((id) => $(id).classList.contains('show')) || selecting) e.preventDefault();
  if ($('dlg').classList.contains('show')) closeDlg(null);
  else if ($('picker').classList.contains('show')) closePicker();
  else if ($('lightbox').classList.contains('show')) closeLightbox();
  else if (ctx.classList.contains('show')) hideCtx();
  else if (selecting) exitSelect();
  else closeProfile();
});
$('chatHead').addEventListener('click', () => currentJid && openProfile(currentJid));
$('meAvatar').addEventListener('click', () => connected && openProfile(null));

// ---------- вход по номеру ----------
$('pairBtn').addEventListener('click', async () => {
  const out = $('pairCode');
  out.className = '';
  out.textContent = 'Получаем код...';
  const res = await window.gw.pair($('phone').value);
  if (res.error) {
    out.className = 'error';
    out.textContent = res.error;
  } else {
    out.textContent = res.code;
  }
});

// ---------- события от главного процесса ----------
window.gw.onCall((d) => toast(d.text));
window.gw.onChanged(() => { loadChats(); loadMessages(); });
window.gw.onUpdate((d) => { if (d.jid === currentJid) loadMessages(); });
window.gw.onStatus((data) => showStatus(data));
window.gw.onPresence((d) => { if (d.jid === currentJid) { presenceRec = d; renderSub(); } });
window.gw.onHistoryDone((d) => { if (d.jid === currentJid) { toast('История и вложения обновлены'); loadMessages(); } });
window.gw.onMessage(async (m) => {
  if (m.jid === currentJid) await loadMessages();
  await loadChats();
});

renderMe(null);
window.gw.getStatus().then(showStatus);
loadChats();

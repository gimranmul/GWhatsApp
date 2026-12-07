import { app, BrowserWindow, ipcMain, Notification, shell, dialog, nativeImage, Tray, Menu } from 'electron'
import makeWASocket, {
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  jidNormalizedUser,
  downloadMediaMessage,
  BufferJSON,
} from '@whiskeysockets/baileys'
import qrcode from 'qrcode'
import pino from 'pino'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { appendFileSync, mkdirSync, readFileSync, writeFileSync, renameSync, existsSync, statSync, rmSync } from 'node:fs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const logger = pino({ level: 'silent' })

// ---------- состояние ----------
const state = {
  status: 'starting', // starting | qr | open | close | loggedOut
  qr: null,
  me: null,
  chats: new Map(),    // jid -> { jid, name, alias, lastText, lastTime, lastFromMe, unread }
  messages: new Map(), // jid -> [message]
  avatars: new Map(),  // jid -> data URL фото ('' = фото нет или скрыто)
  business: new Map(), // jid -> данные бизнес-профиля или null (не бизнес)
  presence: new Map(), // jid -> { p: 'available' | 'composing' | ..., lastSeen }
  activeJid: null,     // открытый в окне чат
}
let win = null
let sock = null

// ---------- настройки приложения ----------
const DEFAULTS = {
  theme: 'dark', zoom: 100, launchAtLogin: false, tray: true,
  enterSends: true, spellcheck: true, emojiReplace: true, autoPhotos: true,
  banners: 'unfocused', notifyMessages: true, notifyGroups: true, notifyCalls: true, preview: true,
  micId: '', speakerId: '', disappearing: 0, dblAction: 'react', dblEmoji: '❤️', custom: {},
}
let settings = { ...DEFAULTS }
let tray = null
let quitting = false
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json')

function loadSettings() {
  try { settings = { ...DEFAULTS, ...JSON.parse(readFileSync(settingsFile(), 'utf8')) } } catch {}
}

function applySettings() {
  try {
    app.setLoginItemSettings({ openAtLogin: !!settings.launchAtLogin, path: process.env.PORTABLE_EXECUTABLE_FILE || process.execPath })
  } catch (e) { log('автозапуск: ' + e.message) }
  if (win && !win.isDestroyed()) win.webContents.setZoomFactor(Math.min(2, Math.max(0.5, settings.zoom / 100)))
}

function showWin() {
  if (!win || win.isDestroyed()) return
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

function ensureTray() {
  if (tray) return
  try {
    tray = new Tray(nativeImage.createFromPath(path.join(__dirname, 'public', 'tray.png')))
    tray.setToolTip('GWhatsApp')
    tray.on('click', showWin)
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Открыть GWhatsApp', click: showWin },
      { label: 'Выход', click: () => { quitting = true; app.quit() } },
    ]))
  } catch (e) { log('трей: ' + e.message) }
}

const isGroup = (jid) => jid.endsWith('@g.us')
const shortJid = (jid) => jid.split('@')[0].split(':')[0]
const displayName = (chat) => chat?.alias || chat?.name

function send(channel, data) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, data)
}

// сообщаем окну, что список чатов изменился
function notifyChanged() {
  send('wa:changed', {})
}

// ---------- лог ----------
function log(text) {
  try {
    const dir = app.getPath('userData')
    mkdirSync(dir, { recursive: true })
    appendFileSync(path.join(dir, 'gwhatsapp.log'), `${new Date().toISOString()} ${text}\n`)
  } catch {}
}
process.on('unhandledRejection', (e) => log('unhandledRejection: ' + (e?.stack || e)))
process.on('uncaughtException', (e) => log('uncaughtException: ' + (e?.stack || e)))

// ---------- разбор сообщений ----------
function unwrap(message) {
  let m = message
  for (let i = 0; i < 5; i++) {
    const inner =
      m.ephemeralMessage?.message ??
      m.viewOnceMessage?.message ??
      m.viewOnceMessageV2?.message ??
      m.viewOnceMessageV2Extension?.message ??
      m.documentWithCaptionMessage?.message
    if (!inner) break
    m = inner
  }
  return m
}

const MEDIA_KINDS = {
  imageMessage: 'image',
  videoMessage: 'video',
  audioMessage: 'audio',
  documentMessage: 'document',
  stickerMessage: 'sticker',
}
const MEDIA_LABEL = { image: '[фото]', video: '[видео]', audio: '[аудио]', document: '[документ]', sticker: '[стикер]' }

function plainText(m) {
  if (m.conversation) return m.conversation
  if (m.extendedTextMessage?.text) return m.extendedTextMessage.text
  if (m.contactMessage) return '[контакт] ' + (m.contactMessage.displayName || '')
  if (m.locationMessage || m.liveLocationMessage) return '[геопозиция]'
  if (m.pollCreationMessage) return '[опрос] ' + (m.pollCreationMessage.name || '')
  if (m.buttonsResponseMessage?.selectedDisplayText) return m.buttonsResponseMessage.selectedDisplayText
  if (m.listResponseMessage?.title) return m.listResponseMessage.title
  if (m.templateButtonReplyMessage?.selectedDisplayText) return m.templateButtonReplyMessage.selectedDisplayText
  return null
}

// Возвращает { text (для списка чатов), caption (для пузыря), media, raw } или null для служебных сообщений
function describeMessage(message) {
  if (!message) return null
  const m = unwrap(message)
  if (m.protocolMessage?.editedMessage) return describeMessage(m.protocolMessage.editedMessage)
  if (m.protocolMessage || m.senderKeyDistributionMessage || m.reactionMessage ||
      (m.messageContextInfo && Object.keys(m).length === 1)) return null

  for (const [kind, type] of Object.entries(MEDIA_KINDS)) {
    const sub = m[kind]
    if (!sub) continue
    const caption = sub.caption || ''
    const label = type === 'audio' && sub.ptt ? '[голосовое]' : MEDIA_LABEL[type]
    const text = `${label} ${type === 'document' ? sub.fileName || caption : caption}`.trim()
    const thumb = sub.jpegThumbnail
    const media = {
      type,
      kind,
      mime: sub.mimetype || '',
      fileName: sub.fileName || '',
      seconds: Number(sub.seconds) || 0,
      size: Number(sub.fileLength) || 0,
      width: Number(sub.width) || 0,
      height: Number(sub.height) || 0,
      ptt: !!sub.ptt,
      thumb: thumb?.length ? `data:image/jpeg;base64,${Buffer.from(thumb).toString('base64')}` : '',
    }
    // всё, что нужно для скачивания файла (без миниатюры)
    const raw = {
      url: sub.url,
      directPath: sub.directPath,
      mediaKey: sub.mediaKey,
      fileEncSha256: sub.fileEncSha256,
      fileSha256: sub.fileSha256,
      fileLength: Number(sub.fileLength) || undefined,
      mimetype: sub.mimetype,
      mediaKeyTimestamp: Number(sub.mediaKeyTimestamp) || undefined,
    }
    return { text, caption, media, raw, quote: getQuote(m) }
  }

  const t = plainText(m)
  return t === null ? null : { text: t, caption: t, quote: getQuote(m) }
}

// цитата (ответ на сообщение): id исходного сообщения, автор и текст
function getQuote(m) {
  const ci = Object.values(m)
    .map((v) => (v && typeof v === 'object' ? v.contextInfo : null))
    .find((c) => c?.stanzaId && c.quotedMessage)
  if (!ci) return undefined
  const q = describeMessage(ci.quotedMessage)
  return { id: ci.stanzaId, participant: ci.participant || '', text: q?.text || '' }
}

// ---------- реакции ----------
const reactorOf = (key) => (key.fromMe ? 'me' : key.participant || key.remoteJid)

function applyReaction(jid, targetId, reactor, emoji) {
  const item = state.messages.get(jid)?.find((x) => x.id === targetId)
  if (!item) return
  item.reactions = item.reactions || {}
  if (emoji) item.reactions[reactor] = emoji
  else delete item.reactions[reactor]
  scheduleSave()
  send('wa:update', { jid })
}

function summarizeReactions(item) {
  const groups = new Map()
  for (const [reactor, emoji] of Object.entries(item.reactions || {})) {
    const g = groups.get(emoji) ?? { emoji, count: 0, mine: false, names: [] }
    g.count++
    if (reactor === 'me') {
      g.mine = true
      g.names.push('Вы')
    } else {
      g.names.push(displayName(state.chats.get(reactor)) || shortJid(reactor))
    }
    groups.set(emoji, g)
  }
  return [...groups.values()]
}

// найти сообщение: сначала в своём чате, потом везде (идентификаторы уникальны)
function findItem(jid, id) {
  const own = state.messages.get(jid)?.find((x) => x.id === id)
  if (own) return own
  for (const list of state.messages.values()) {
    const hit = list.find((x) => x.id === id)
    if (hit) return hit
  }
  return undefined
}

// ключ сообщения для запросов к WhatsApp (у старых записей его нет — собираем)
function keyOf(item, jid) {
  return (
    item.key ?? {
      id: item.id,
      remoteJid: jid,
      fromMe: item.fromMe,
      participant: isGroup(jid) && !item.fromMe ? item.senderJid : undefined,
    }
  )
}

// сообщение для окна: без служебных данных для скачивания
function serialize(item) {
  const { raw, reactions, quote, ...rest } = item
  let q
  if (quote) {
    const orig = findItem(item.jid, quote.id)
    const whoJid = orig ? orig.senderJid : quote.participant || (item.fromMe ? item.jid : 'me')
    const mine = whoJid === 'me' || (state.me && shortJid(whoJid) === shortJid(state.me.id))
    q = {
      id: quote.id,
      text: orig ? orig.text : quote.text,
      sender: mine ? 'Вы' : displayName(state.chats.get(whoJid)) || orig?.sender || shortJid(whoJid),
    }
  }
  return { ...rest, quote: q, reactions: summarizeReactions(item) }
}

// пересчитать последнее сообщение чата (после удаления)
function rebuildLast(jid) {
  const chat = state.chats.get(jid)
  if (!chat) return
  const last = (state.messages.get(jid) ?? []).slice(-1)[0]
  chat.lastText = last?.text || ''
  chat.lastTime = last?.time || chat.lastTime
  chat.lastFromMe = last?.fromMe
}

function removeLocal(jid, id) {
  const list = state.messages.get(jid)
  if (list) state.messages.set(jid, list.filter((x) => x.id !== id))
}

// сообщение удалили у всех
function markDeleted(jid, id) {
  const item = findItem(jid, id)
  if (!item) return
  item.text = 'Сообщение удалено'
  item.caption = 'Сообщение удалено'
  item.media = undefined
  item.raw = undefined
  item.quote = undefined
  item.deleted = true
  rebuildLast(item.jid)
  scheduleSave()
  send('wa:update', { jid: item.jid })
}

function setPinned(jid, id, pinned) {
  const item = findItem(jid, id)
  if (!item) return
  item.pinned = !!pinned
  scheduleSave()
  send('wa:update', { jid: item.jid })
}

// ---------- @lid -> номер телефона ----------
// С другого устройства WhatsApp присылает чат под скрытым id (@lid); склеиваем его с чатом по номеру
const lidMap = new Map()
const isNumericName = (n) => !n || /^[\d+\s-]+$/.test(n)

function learnLid(a, b) {
  if (!a || !b) return
  const lid = a.endsWith('@lid') ? a : b.endsWith('@lid') ? b : null
  const pn = a.endsWith('@s.whatsapp.net') ? a : b.endsWith('@s.whatsapp.net') ? b : null
  if (lid && pn) lidMap.set(jidNormalizedUser(lid), jidNormalizedUser(pn))
}
const canon = (jid) => (jid && jid.endsWith('@lid') ? lidMap.get(jidNormalizedUser(jid)) || jid : jid)

function mergeChat(from, to) {
  if (from === to) return
  const a = state.messages.get(from) || []
  const b = state.messages.get(to) || []
  const ids = new Set(b.map((x) => x.id))
  const extra = a.filter((x) => !ids.has(x.id))
  for (const x of extra) {
    x.jid = to
    if (x.key) x.key.remoteJid = to
  }
  const all = [...b, ...extra].sort((x, y) => x.time - y.time)
  if (all.length) state.messages.set(to, all.slice(-500))
  state.messages.delete(from)

  const c1 = state.chats.get(from)
  const c2 = state.chats.get(to)
  if (c1 || c2) {
    const chat = c2 ?? { ...c1, jid: to }
    if (c1 && c2) {
      if (isNumericName(c2.name) && !isNumericName(c1.name)) chat.name = c1.name
      if (!chat.alias && c1.alias) chat.alias = c1.alias
      chat.unread = (c1.unread || 0) + (c2.unread || 0)
      if ((c1.lastTime || 0) > (c2.lastTime || 0)) {
        chat.lastTime = c1.lastTime
        chat.lastText = c1.lastText
        chat.lastFromMe = c1.lastFromMe
      }
    }
    state.chats.set(to, chat)
    state.chats.delete(from)
    if (all.length) rebuildLast(to)
  }
  if (state.activeJid === from) state.activeJid = to
}

let lidTimer = null
function scheduleResolveLids() {
  clearTimeout(lidTimer)
  lidTimer = setTimeout(() => resolveLids().catch((e) => log('lid: ' + e.message)), 600)
}

async function resolveLids() {
  const lids = [...new Set([...state.chats.keys(), ...state.messages.keys()])].filter((j) => j.endsWith('@lid'))
  let changed = false
  for (const lid of lids) {
    let pn = lidMap.get(jidNormalizedUser(lid))
    if (!pn) {
      try {
        const r = await sock?.signalRepository?.lidMapping?.getPNForLID?.(lid)
        if (r) { pn = jidNormalizedUser(r); lidMap.set(jidNormalizedUser(lid), pn) }
      } catch {}
    }
    if (pn) { mergeChat(lid, pn); changed = true }
  }
  if (changed) { scheduleSave(); notifyChanged() }
}

// ---------- сохранение сообщений ----------
function storeMessage(msg, { notify = true } = {}) {
  learnLid(msg.key?.remoteJid, msg.key?.remoteJidAlt)
  const jid = canon(msg.key?.remoteJid)
  if (jid?.endsWith('@lid')) scheduleResolveLids()
  if (!jid || jid === 'status@broadcast' || !msg.message) return

  const inner = unwrap(msg.message)
  if (inner.reactionMessage) {
    const r = inner.reactionMessage
    if (r.key?.id) applyReaction(jid, r.key.id, reactorOf(msg.key), r.text)
    return
  }

  // удаление у всех и закрепление приходят служебными сообщениями
  const proto = inner.protocolMessage
  if (proto?.key?.id && !proto.editedMessage && (proto.type === 0 || proto.type === undefined || proto.type === 'REVOKE')) {
    markDeleted(jid, proto.key.id)
    return
  }
  if (inner.pinInChatMessage?.key?.id) {
    setPinned(jid, inner.pinInChatMessage.key.id, inner.pinInChatMessage.type === 1)
    return
  }

  const d = describeMessage(msg.message)
  if (!d) return

  const time = Number(msg.messageTimestamp) * 1000 || Date.now()
  const key = { id: msg.key.id, remoteJid: jid, fromMe: !!msg.key.fromMe, participant: msg.key.participant }
  const list = state.messages.get(jid) ?? []

  // уже есть: дополняем данными (например, миниатюрой после догрузки истории)
  const existing = list.find((x) => x.id === msg.key.id)
  if (existing) {
    if (d.media && (!existing.media || !existing.raw)) {
      existing.media = d.media
      existing.raw = d.raw
      existing.caption = d.caption
      existing.text = d.text
    }
    existing.key = existing.key ?? key
    if (d.quote && !existing.quote) existing.quote = d.quote
    if (typeof msg.status === 'number' && msg.status > (existing.status || 0)) existing.status = msg.status
    scheduleSave()
    return
  }

  const item = {
    id: msg.key.id,
    jid,
    fromMe: !!msg.key.fromMe,
    text: d.text,
    caption: d.caption,
    time,
    sender: msg.key.fromMe ? 'Вы' : msg.pushName || shortJid(msg.key.participant || jid),
    senderJid: msg.key.fromMe ? 'me' : msg.key.participant || jid,
    key,
    // свои сообщения считаем отправленными (две серые галочки), прочитанные получат синие
    status: msg.key.fromMe ? Math.max(2, Number(msg.status) || 0) : undefined,
    quote: d.quote,
    media: d.media,
    raw: d.raw,
    reactions: {},
  }
  list.push(item)
  list.sort((a, b) => a.time - b.time)
  state.messages.set(jid, list.slice(-500))

  // в группах pushName принадлежит автору сообщения, а не названию чата
  const personName = !isGroup(jid) && !msg.key.fromMe ? msg.pushName : null
  const chat = state.chats.get(jid) ?? { jid, name: personName || shortJid(jid), unread: 0 }
  if (personName) chat.name = personName
  if (time >= (chat.lastTime || 0)) {
    chat.lastText = d.text
    chat.lastTime = time
    chat.lastFromMe = item.fromMe
  }
  // если чат открыт и окно в фокусе — сразу помечаем прочитанным
  const watching = state.activeJid === jid && win?.isFocused()
  if (notify && !item.fromMe) {
    if (watching) markRead(jid, [item])
    else chat.unread = (chat.unread || 0) + 1
  }
  state.chats.set(jid, chat)

  scheduleSave()
  if (notify) {
    send('wa:message', serialize(item))
    const quiet = chat.mutedUntil > Date.now()
    const allowed = settings.banners !== 'never' && (isGroup(jid) ? settings.notifyGroups : settings.notifyMessages)
    if (!item.fromMe && !quiet && allowed && Notification.isSupported() && (!win || !win.isFocused())) {
      const n = new Notification({ title: displayName(chat), body: settings.preview ? d.text : 'Новое сообщение' })
      n.on('click', showWin)
      n.show()
    }
  }
}

// статус доставки: 1 ожидает, 2 отправлено, 3 доставлено, 4 прочитано, 5 прослушано
function bumpStatus(jid, id, status) {
  // чат в уведомлении может называться иначе (@lid и номер), поэтому ищем и по всем чатам
  const item = findItem(jid, id)
  if (!item || !item.fromMe) return
  jid = item.jid
  if (status > (item.status || 0)) {
    item.status = status
    scheduleSave()
    send('wa:update', { jid })
  }
}

// ---------- аккаунты ----------
// Подключён один аккаунт за раз; данные каждого лежат в своей папке. Первый хранится в корне, как раньше.
const accountsFile = () => path.join(app.getPath('userData'), 'accounts.json')
let accounts = { list: [{ id: 'a1', name: '', phone: '' }], active: 'a1' }
function loadAccounts() {
  try {
    const a = JSON.parse(readFileSync(accountsFile(), 'utf8'))
    if (a?.list?.length && a.list.some((x) => x.id === a.active)) accounts = a
  } catch {}
}
function saveAccounts() {
  try { writeFileSync(accountsFile(), JSON.stringify(accounts, null, 2)) } catch (e) { log('аккаунты: ' + e.message) }
}
const accountDir = (id = accounts.active) => (id === 'a1' ? app.getPath('userData') : path.join(app.getPath('userData'), 'accounts', id))

// ---------- кэш на диске ----------
// Без него список пропадает при каждом перезапуске: история приходит только сразу после привязки
const cacheFile = () => path.join(accountDir(), 'cache.json')
let saveTimer = null

function scheduleSave() {
  clearTimeout(saveTimer)
  saveTimer = setTimeout(saveCache, 1500)
}

function saveCache() {
  try {
    const data = {
      chats: [...state.chats.values()],
      messages: Object.fromEntries(state.messages),
      lids: Object.fromEntries(lidMap),
      avatars: Object.fromEntries(state.avatars),
      business: Object.fromEntries(state.business),
    }
    const file = cacheFile()
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file + '.tmp', JSON.stringify(data, BufferJSON.replacer))
    renameSync(file + '.tmp', file)
  } catch (e) {
    log('ошибка сохранения кэша: ' + e.message)
  }
}

function loadCache() {
  try {
    const data = JSON.parse(readFileSync(cacheFile(), 'utf8'), BufferJSON.reviver)
    for (const c of data.chats || []) state.chats.set(c.jid, c)
    for (const [jid, list] of Object.entries(data.messages || {})) state.messages.set(jid, list)
    for (const [l, p] of Object.entries(data.lids || {})) lidMap.set(l, p)
    for (const [jid, a] of Object.entries(data.avatars || {})) state.avatars.set(jid, a)
    for (const [jid, b] of Object.entries(data.business || {})) state.business.set(jid, b)
    log(`кэш загружен: чатов=${state.chats.size}`)
  } catch {
    // кэша ещё нет
  }
}

// ---------- сброс сессии (выход из аккаунта) ----------
function clearState() {
  clearTimeout(saveTimer)
  state.chats.clear(); state.messages.clear(); state.avatars.clear(); state.business.clear(); state.presence.clear(); lidMap.clear()
  state.me = null
  state.qr = null
  state.activeJid = null
  watchJid = null
}

function resetSession() {
  const id = accounts.active
  const dir = accountDir(id)
  try { rmSync(path.join(dir, 'auth'), { recursive: true, force: true }) } catch (e) { log('сброс auth: ' + e.message) }
  try { rmSync(path.join(dir, 'media'), { recursive: true, force: true }) } catch {}
  try { rmSync(cacheFile(), { force: true }) } catch {}
  clearState()
  // если есть другие аккаунты, выходим из этого и переключаемся на следующий
  if (accounts.list.length > 1) {
    if (id !== 'a1') { try { rmSync(dir, { recursive: true, force: true }) } catch {} }
    accounts.list = accounts.list.filter((a) => a.id !== id)
    accounts.active = accounts.list[0].id
    saveAccounts()
    loadCache()
    send('wa:accountChanged', {})
  }
  state.status = 'starting'
  notifyChanged()
  log('сессия сброшена')
  setTimeout(() => connectWhatsApp().catch((e) => log('Ошибка запуска: ' + (e?.stack || e))), 1000)
}

async function switchAccount(id) {
  if (id === accounts.active) return
  saveCache()
  const old = sock
  sock = null
  try { old?.end(undefined) } catch {}
  clearState()
  accounts.active = id
  saveAccounts()
  state.status = 'starting'
  loadCache()
  log('переключение на аккаунт ' + id)
  send('wa:accountChanged', {})
  send('wa:status', { status: 'starting' })
  connectWhatsApp().catch((e) => log('Ошибка запуска: ' + (e?.stack || e)))
}

// ---------- WhatsApp ----------
async function connectWhatsApp() {
  const authDir = path.join(accountDir(), 'auth')
  const { state: authState, saveCreds } = await useMultiFileAuthState(authDir)
  const { version } = await fetchLatestBaileysVersion().catch(() => ({ version: undefined }))

  sock = makeWASocket({
    auth: authState,
    version,
    logger,
    browser: ['GWhatsApp', 'Desktop', '1.0.0'],
    markOnlineOnConnect: false,
    syncFullHistory: true,
  })
  const mySock = sock

  sock.ev.on('creds.update', saveCreds)

  sock.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
    if (sock !== mySock) return // сокет прежнего аккаунта
    if (qr) {
      state.status = 'qr'
      state.qr = await qrcode.toDataURL(qr, { width: 280, margin: 2 })
      send('wa:status', { status: 'qr', qr: state.qr })
    }
    if (connection === 'open') {
      log('подключено как ' + sock.user?.id)
      state.status = 'open'
      state.qr = null
      state.me = sock.user
      const acc = accounts.list.find((a) => a.id === accounts.active)
      if (acc && sock.user?.id) {
        acc.name = sock.user.name || acc.name
        acc.phone = shortJid(sock.user.id)
        saveAccounts()
      }
      send('wa:status', { status: 'open', me: state.me })
      scheduleResolveLids()
      if (win?.isFocused()) setOnline(true)
    }
    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode
      state.status = 'close'
      send('wa:status', { status: 'close' })
      if (code === DisconnectReason.loggedOut) {
        state.status = 'loggedOut'
        send('wa:status', { status: 'loggedOut' })
        resetSession()
      } else {
        setTimeout(() => connectWhatsApp().catch(console.error), 2000)
      }
    }
  })

  sock.ev.on('messages.upsert', ({ messages, type }) => {
    for (const msg of messages) storeMessage(msg, { notify: type === 'notify' })
  })

  // статусы доставки и прочтения
  sock.ev.on('messages.update', (updates) => {
    for (const u of updates) {
      if (typeof u.update?.status === 'number') bumpStatus(u.key.remoteJid, u.key.id, u.update.status)
    }
  })
  sock.ev.on('message-receipt.update', (updates) => {
    for (const u of updates) {
      const jid = u.key.remoteJid
      if (!jid || isGroup(jid)) continue // в группах берём общий статус из messages.update
      const r = u.receipt || {}
      const st = r.readTimestamp || r.playedTimestamp ? 4 : r.receiptTimestamp ? 3 : 0
      if (st) bumpStatus(jid, u.key.id, st)
    }
  })

  // присутствие собеседника (в сети, печатает, когда был в сети)
  sock.ev.on('presence.update', ({ id, presences }) => {
    if (!id || isGroup(id)) return
    for (const [who, p] of Object.entries(presences || {})) {
      if (state.me && shortJid(who) === shortJid(state.me.id)) continue // это мы сами
      const watching = watchJid && [id, who].some((x) => x === watchJid || shortJid(x) === shortJid(watchJid))
      const target = watching ? watchJid : id
      const rec = { p: p.lastKnownPresence, lastSeen: p.lastSeen ? Number(p.lastSeen) * 1000 : 0 }
      state.presence.set(target, rec)
      send('wa:presence', { jid: target, ...rec })
    }
  })

  // входящие звонки: принять их здесь нельзя, но можно сообщить о них
  sock.ev.on('call', (calls) => {
    for (const c of calls) {
      if (c.status !== 'offer') continue
      const chat = state.chats.get(canon(c.chatId)) || state.chats.get(canon(c.from))
      const who = displayName(chat) || shortJid(c.from || '')
      const text = `Входящий ${c.isVideo ? 'видео' : ''}звонок: ${who}. Ответьте в WhatsApp на телефоне.`
      send('wa:call', { text })
      if (settings.notifyCalls && settings.banners !== 'never' && Notification.isSupported()) new Notification({ title: 'GWhatsApp', body: text }).show()
    }
  })

  // архив, закрепление и звук, изменённые на телефоне
  sock.ev.on('chats.update', (updates) => {
    for (const u of updates) {
      const chat = state.chats.get(canon(u.id))
      if (!chat) continue
      if ('archived' in u) chat.archived = !!u.archived
      if ('pinned' in u) chat.pinned = !!u.pinned
      if ('muteEndTime' in u) chat.mutedUntil = Number(u.muteEndTime) || 0
    }
    scheduleSave()
    notifyChanged()
  })

  // реакции
  sock.ev.on('messages.reaction', (list) => {
    for (const { key, reaction } of list) {
      if (key?.id && reaction?.key) applyReaction(key.remoteJid, key.id, reactorOf(reaction.key), reaction.text)
    }
  })

  // имена контактов (для чатов без pushName, например у номеров в формате @lid)
  const applyContact = (c) => {
    learnLid(c.id, c.lid || c.phoneNumber)
    const id = canon(c.id)
    const name = c.name || c.notify
    if (!id || !name) return
    const chat = state.chats.get(id) ?? { jid: id, name, unread: 0 }
    chat.name = name
    state.chats.set(id, chat)
    scheduleSave()
  }
  sock.ev.on('contacts.upsert', (contacts) => contacts.forEach(applyContact))
  sock.ev.on('contacts.update', (contacts) => contacts.forEach(applyContact))

  // синхронизация: чаты, контакты и сообщения (в том числе догруженная по запросу история)
  sock.ev.on('messaging-history.set', ({ chats, contacts, messages, syncType, isLatest }) => {
    log(`история: тип=${syncType} чатов=${chats?.length ?? 0} контактов=${contacts?.length ?? 0} сообщений=${messages?.length ?? 0} последняя=${isLatest}`)
    contacts?.forEach(applyContact)
    chats?.forEach((c) => {
      learnLid(c.id, c.lidJid || c.pnJid)
      c = { ...c, id: canon(c.id) }
      const existing = state.chats.get(c.id) ?? { jid: c.id, name: c.name || shortJid(c.id), unread: 0 }
      if (c.name) existing.name = c.name
      if (c.unreadCount > 0) existing.unread = c.unreadCount
      const ts = Number(c.conversationTimestamp) * 1000
      if (ts > (existing.lastTime || 0)) existing.lastTime = ts
      state.chats.set(c.id, existing)
    })
    messages?.forEach((msg) => storeMessage(msg, { notify: false }))
    scheduleResolveLids()
    continueRefresh(messages)
    notifyChanged()
    scheduleSave()
  })

  sock.ev.on('chats.upsert', (chats) => {
    for (let c of chats) {
      c = { ...c, id: canon(c.id) }
      const existing = state.chats.get(c.id) ?? { jid: c.id, name: c.name || shortJid(c.id), unread: 0 }
      if (c.name) existing.name = c.name
      state.chats.set(c.id, existing)
    }
  })
}

// ---------- IPC: основное ----------
ipcMain.handle('wa:status', () => ({ status: state.status, qr: state.qr, me: state.me }))

ipcMain.handle('wa:chats', () =>
  [...state.chats.values()]
    .sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || (b.lastTime || 0) - (a.lastTime || 0))
    .map((c) => ({ ...c, name: displayName(c), realName: c.name }))
)

// отправляем отправителю «прочитано» (синие галочки) для входящих сообщений открытого чата
function markRead(jid, items) {
  if (state.status !== 'open' || !sock) return
  const todo = items.filter((x) => !x.fromMe && !x.readSent).slice(-50)
  if (!todo.length) return
  sock.readMessages(todo.map((x) => ({ ...keyOf(x, jid) })))
    .then(() => todo.forEach((x) => { x.readSent = true }))
    .catch((e) => log('readMessages: ' + e.message))
}

ipcMain.handle('wa:messages', (_e, jid) => {
  state.activeJid = jid
  const chat = state.chats.get(jid)
  const list = state.messages.get(jid) ?? []
  if (chat?.unread) markRead(jid, list)
  if (chat) { chat.unread = 0; chat.markedUnread = false }
  return list.map(serialize)
})

ipcMain.handle('wa:send', async (_e, { jid, text, quoteId }) => {
  if (!jid || !text?.trim()) return { error: 'Пустое сообщение' }
  if (state.status !== 'open') return { error: 'Нет подключения к WhatsApp' }
  try {
    const opts = {}
    const q = quoteId ? findItem(jid, quoteId) : null
    if (q) opts.quoted = { key: keyOf(q, jid), message: { conversation: q.text || '' } }
    const sent = await sock.sendMessage(jid, { text }, opts)
    storeMessage(sent, { notify: false })
    return { ok: true }
  } catch (e) {
    return { error: e.message }
  }
})

// реакция на сообщение (пустой emoji убирает свою реакцию)
ipcMain.handle('wa:react', async (_e, { jid, id, emoji }) => {
  const item = state.messages.get(jid)?.find((x) => x.id === id)
  if (!item) return { error: 'Сообщение не найдено' }
  if (state.status !== 'open') return { error: 'Нет подключения к WhatsApp' }
  const key = item.key ?? {
    id: item.id,
    remoteJid: jid,
    fromMe: item.fromMe,
    participant: isGroup(jid) && !item.fromMe ? item.senderJid : undefined,
  }
  try {
    await sock.sendMessage(jid, { react: { text: emoji || '', key } })
    applyReaction(jid, id, 'me', emoji)
    return { ok: true }
  } catch (e) {
    return { error: e.message }
  }
})

// Вход по коду из 8 символов (вместо QR): вводится номер телефона с кодом страны
ipcMain.handle('wa:pair', async (_e, phone) => {
  if (!sock) return { error: 'Подключение ещё не готово, подождите секунду' }
  if (sock.authState.creds.registered) return { error: 'Уже выполнен вход' }
  const digits = String(phone || '').replace(/\D/g, '')
  if (digits.length < 10) return { error: 'Введите номер полностью, с кодом страны (например, 79991234567)' }
  try {
    const code = await sock.requestPairingCode(digits)
    return { code }
  } catch (e) {
    return { error: e.message }
  }
})

// Изменить имя: чужое — только у вас в приложении, своё — настоящее имя профиля WhatsApp
ipcMain.handle('wa:rename', async (_e, { jid, name }) => {
  const clean = String(name || '').trim().slice(0, 60)
  if (!jid) {
    if (!clean) return { error: 'Имя не может быть пустым' }
    if (state.status !== 'open') return { error: 'Нет подключения к WhatsApp' }
    try {
      await sock.updateProfileName(clean)
      if (state.me) state.me.name = clean
      send('wa:status', { status: state.status, me: state.me })
      return { ok: true, name: clean }
    } catch (e) {
      return { error: e.message }
    }
  }
  const chat = state.chats.get(jid) ?? { jid, name: shortJid(jid), unread: 0 }
  chat.alias = clean || undefined // пустое имя возвращает настоящее
  state.chats.set(jid, chat)
  scheduleSave()
  notifyChanged()
  return { ok: true, name: displayName(chat) }
})

// Обновить историю чата с телефона: идём пачками по 50 от самого нового сообщения вглубь.
// Уже сохранённые сообщения дополняются вложениями (фото, аудио, документы), плюс подгружается ещё одна пачка старее.
const refreshJobs = new Map() // jid -> { oldestCached, extra, steps, timer }

function finishRefresh(jid) {
  const job = refreshJobs.get(jid)
  if (!job) return
  clearTimeout(job.timer)
  refreshJobs.delete(jid)
  send('wa:historyDone', { jid })
}

function continueRefresh(messages) {
  if (!refreshJobs.size || !messages?.length) return
  const byJid = new Map()
  for (const m of messages) {
    const j = m.key?.remoteJid
    if (j && refreshJobs.has(j)) byJid.set(j, [...(byJid.get(j) ?? []), m])
  }
  for (const [jid, batch] of byJid) {
    const job = refreshJobs.get(jid)
    clearTimeout(job.timer)
    const oldest = batch.reduce((a, b) => (Number(b.messageTimestamp) < Number(a.messageTimestamp) ? b : a))
    const oldestMs = Number(oldest.messageTimestamp) * 1000
    job.steps++
    let more = job.steps < 30 && batch.length >= 30 // неполная пачка — история закончилась
    if (more && oldestMs <= job.oldestCached) {
      if (job.extra <= 0) more = false
      else job.extra--
    }
    if (more) {
      job.timer = setTimeout(() => finishRefresh(jid), 25000)
      sock.fetchMessageHistory(50, oldest.key, oldestMs).catch(() => finishRefresh(jid))
    } else {
      finishRefresh(jid)
    }
  }
}

ipcMain.handle('wa:history', async (_e, jid) => {
  if (state.status !== 'open') return { error: 'Нет подключения к WhatsApp' }
  const list = state.messages.get(jid) ?? []
  const newest = list[list.length - 1]
  if (!newest) return { error: 'В этом чате пока нет сообщений' }
  finishRefresh(jid)
  refreshJobs.set(jid, { oldestCached: list[0].time, extra: 1, steps: 0, timer: setTimeout(() => finishRefresh(jid), 25000) })
  try {
    await sock.fetchMessageHistory(50, keyOf(newest, jid), newest.time)
    return { ok: true }
  } catch (e) {
    finishRefresh(jid)
    return { error: e.message }
  }
})

// ---------- IPC: действия над сообщениями ----------
// переслать сообщения в другой чат
ipcMain.handle('wa:forward', async (_e, { fromJid, ids, toJid }) => {
  if (state.status !== 'open') return { error: 'Нет подключения к WhatsApp' }
  let count = 0
  for (const id of ids) {
    const item = findItem(fromJid, id)
    if (!item || item.deleted) continue
    const message =
      item.media && item.raw
        ? {
            [item.media.kind]: {
              ...item.raw,
              mimetype: item.media.mime || item.raw.mimetype,
              caption: item.caption || undefined,
              fileName: item.media.fileName || undefined,
              seconds: item.media.seconds || undefined,
              ptt: item.media.ptt || undefined,
            },
          }
        : { conversation: item.caption || item.text }
    try {
      const sent = await sock.sendMessage(toJid, { forward: { key: keyOf(item, fromJid), message } })
      if (sent) storeMessage(sent, { notify: false })
      count++
    } catch (e) {
      log('пересылка: ' + e.message)
    }
  }
  notifyChanged()
  return count ? { ok: true, count } : { error: 'Не удалось переслать сообщение' }
})

// удалить: «у меня» убирает сообщение только у вас, «у всех» — только свои сообщения
ipcMain.handle('wa:delete', async (_e, { jid, ids, everyone }) => {
  let count = 0
  for (const id of ids) {
    const item = findItem(jid, id)
    if (!item) continue
    const key = keyOf(item, jid)
    try {
      if (everyone && item.fromMe) await sock.sendMessage(jid, { delete: key })
      else if (state.status === 'open') {
        await sock.chatModify({ deleteForMe: { deleteMedia: false, key, timestamp: Math.floor(item.time / 1000) } }, jid)
      }
    } catch (e) {
      log('удаление: ' + e.message)
      if (everyone) return { error: 'Не удалось удалить у всех: ' + e.message }
    }
    removeLocal(jid, id)
    count++
  }
  rebuildLast(jid)
  scheduleSave()
  notifyChanged()
  return { ok: true, count }
})

ipcMain.handle('wa:pin', async (_e, { jid, id, pin }) => {
  const item = findItem(jid, id)
  if (!item) return { error: 'Сообщение не найдено' }
  if (state.status !== 'open') return { error: 'Нет подключения к WhatsApp' }
  try {
    const key = keyOf(item, jid)
    await sock.sendMessage(jid, pin ? { pin: key, type: 1, time: 604800 } : { pin: key, type: 2 })
    setPinned(jid, id, pin)
    return { ok: true }
  } catch (e) {
    return { error: e.message }
  }
})

ipcMain.handle('wa:star', async (_e, { jid, id, star }) => {
  const item = findItem(jid, id)
  if (!item) return { error: 'Сообщение не найдено' }
  if (state.status !== 'open') return { error: 'Нет подключения к WhatsApp' }
  try {
    await sock.star(jid, [{ id, fromMe: item.fromMe }], star)
    item.starred = !!star
    scheduleSave()
    send('wa:update', { jid: item.jid })
    return { ok: true }
  } catch (e) {
    return { error: e.message }
  }
})

ipcMain.handle('wa:starred', () => {
  const out = []
  for (const [jid, list] of state.messages) {
    for (const m of list) {
      if (m.starred) out.push({ jid, chatName: displayName(state.chats.get(jid)) || shortJid(jid), id: m.id, text: m.text, time: m.time, fromMe: m.fromMe, sender: m.sender })
    }
  }
  return out.sort((a, b) => b.time - a.time)
})

// в Baileys нет отправки жалоб в WhatsApp, поэтому «пожаловаться» сводится к блокировке контакта
ipcMain.handle('wa:block', async (_e, jid) => {
  if (state.status !== 'open') return { error: 'Нет подключения к WhatsApp' }
  try {
    await sock.updateBlockStatus(jid, 'block')
    return { ok: true }
  } catch (e) {
    return { error: e.message }
  }
})


// ---------- действия над чатом ----------
function lastMsgs(jid) {
  const x = (state.messages.get(jid) ?? []).slice(-1)[0]
  return x ? [{ key: keyOf(x, jid), messageTimestamp: Math.floor(x.time / 1000) }] : []
}

ipcMain.handle('wa:chatAction', async (_e, { jid, action, value }) => {
  const chat = state.chats.get(jid)
  if (!chat) return { error: 'Чат не найден' }
  const online = state.status === 'open' && sock
  try {
    switch (action) {
      case 'archive':
        if (online) await sock.chatModify({ archive: !!value, lastMessages: lastMsgs(jid) }, jid)
        chat.archived = !!value
        if (value) chat.pinned = false
        break
      case 'mute':
        if (online) await sock.chatModify({ mute: value ? Number(value) : null }, jid)
        chat.mutedUntil = value ? Date.now() + Number(value) : 0
        break
      case 'pin':
        if (online) await sock.chatModify({ pin: !!value }, jid)
        chat.pinned = !!value
        break
      case 'unread':
        if (online) await sock.chatModify({ markRead: !value, lastMessages: lastMsgs(jid) }, jid)
        chat.markedUnread = !!value
        if (!value) chat.unread = 0
        break
      case 'favorite': // в WhatsApp для этого нет API, храним только у себя
        chat.favorite = !!value
        break
      case 'clear':
        if (online) await sock.chatModify({ clear: true, lastMessages: lastMsgs(jid) }, jid)
        state.messages.set(jid, [])
        chat.lastText = ''
        break
      case 'delete':
        if (online) await sock.chatModify({ delete: true, lastMessages: lastMsgs(jid) }, jid)
        state.messages.delete(jid)
        state.chats.delete(jid)
        break
      case 'block':
        if (online) await sock.updateBlockStatus(jid, value ? 'block' : 'unblock')
        break
      default:
        return { error: 'Неизвестное действие' }
    }
  } catch (e) {
    log('chatAction ' + action + ': ' + e.message)
    return { error: e.message }
  }
  scheduleSave()
  notifyChanged()
  return { ok: true }
})

// ---------- вложения и голосовые ----------
const MIME = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
  mp4: 'video/mp4', mov: 'video/quicktime', mkv: 'video/x-matroska', webm: 'video/webm',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', ogg: 'audio/ogg; codecs=opus', opus: 'audio/ogg; codecs=opus', wav: 'audio/wav', aac: 'audio/aac',
  pdf: 'application/pdf', zip: 'application/zip', txt: 'text/plain',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
}

// отправка файла: тип определяем по расширению
async function sendFile(jid, buf, name, caption) {
  const ext = path.extname(name).slice(1).toLowerCase()
  const mimetype = MIME[ext] || 'application/octet-stream'
  let content
  if (['jpg', 'jpeg', 'png', 'webp'].includes(ext)) content = { image: buf, caption }
  else if (['mp4', 'mov', 'mkv', 'webm'].includes(ext)) content = { video: buf, caption }
  else if (['mp3', 'm4a', 'ogg', 'opus', 'wav', 'aac'].includes(ext)) content = { audio: buf, mimetype }
  else content = { document: buf, fileName: name, mimetype }
  const msg = await sock.sendMessage(jid, content)
  storeMessage(msg, { notify: false })
  // у отправленных фото нет миниатюры — делаем её сами, иначе в ленте пустая заглушка
  if (content.image) {
    const item = findItem(jid, msg.key.id)
    const img = nativeImage.createFromBuffer(buf)
    if (item?.media && !img.isEmpty()) {
      const { width, height } = img.getSize()
      item.media.width = item.media.width || width
      item.media.height = item.media.height || height
      if (!item.media.thumb) {
        const small = width > 320 ? img.resize({ width: 320 }) : img
        item.media.thumb = 'data:image/jpeg;base64,' + small.toJPEG(70).toString('base64')
      }
      scheduleSave()
    }
  }
}

ipcMain.handle('wa:attach', async (_e, { jid, caption }) => {
  if (state.status !== 'open') return { error: 'Нет подключения к WhatsApp' }
  const r = await dialog.showOpenDialog(win, { title: 'Выберите файлы', properties: ['openFile', 'multiSelections'] })
  if (r.canceled || !r.filePaths.length) return { canceled: true }
  let sent = 0
  for (const file of r.filePaths) {
    try {
      if (statSync(file).size > 100 * 1024 * 1024) return { error: path.basename(file) + ': файл больше 100 МБ' }
      await sendFile(jid, readFileSync(file), path.basename(file), sent === 0 ? caption || undefined : undefined)
      sent++
    } catch (e) {
      log('отправка файла: ' + e.message)
      return { error: 'Не удалось отправить файл: ' + e.message }
    }
  }
  return { ok: true, count: sent }
})

// файлы, вставленные из буфера обмена (Ctrl+V)
ipcMain.handle('wa:sendBytes', async (_e, { jid, files, caption }) => {
  if (state.status !== 'open') return { error: 'Нет подключения к WhatsApp' }
  let sent = 0
  for (const f of files) {
    try {
      if (f.bytes.byteLength > 100 * 1024 * 1024) return { error: f.name + ': файл больше 100 МБ' }
      await sendFile(jid, Buffer.from(f.bytes), f.name, sent === 0 ? caption || undefined : undefined)
      sent++
    } catch (e) {
      log('вставка файла: ' + e.message)
      return { error: 'Не удалось отправить файл: ' + e.message }
    }
  }
  return { ok: true, count: sent }
})

ipcMain.handle('wa:voice', async (_e, { jid, bytes, seconds }) => {
  if (state.status !== 'open') return { error: 'Нет подключения к WhatsApp' }
  try {
    const msg = await sock.sendMessage(jid, {
      audio: Buffer.from(bytes),
      ptt: true,
      mimetype: 'audio/ogg; codecs=opus',
      seconds: Math.max(1, Math.round(seconds || 1)),
    })
    storeMessage(msg, { notify: false })
    return { ok: true }
  } catch (e) {
    log('голосовое: ' + e.message)
    return { error: e.message }
  }
})

// ссылка на звонок: единственное, что умеет создавать неофициальный клиент
ipcMain.handle('wa:callLink', async (_e, { jid, type }) => {
  if (state.status !== 'open') return { error: 'Нет подключения к WhatsApp' }
  try {
    const token = await sock.createCallLink(type === 'video' ? 'video' : 'audio')
    if (!token) return { error: 'WhatsApp не вернул ссылку' }
    const url = `https://call.whatsapp.com/${type === 'video' ? 'video' : 'voice'}/${token}`
    const msg = await sock.sendMessage(jid, { text: url })
    storeMessage(msg, { notify: false })
    return { ok: true }
  } catch (e) {
    return { error: e.message }
  }
})

// звонки через неофициальный API недоступны: предлагаем открыть чат в обычном WhatsApp
ipcMain.handle('wa:openOfficial', (_e, jid) => {
  const num = jid?.endsWith('@s.whatsapp.net') ? jid.split('@')[0] : ''
  return shell.openExternal('whatsapp://send' + (num ? '?phone=' + num : '')).then(() => ({ ok: true })).catch(() => ({ error: 'Обычный WhatsApp не установлен' }))
})

// ---------- IPC: аккаунты ----------
ipcMain.handle('wa:accounts', () => ({ active: accounts.active, list: accounts.list }))

ipcMain.handle('wa:switchAccount', async (_e, id) => {
  if (!accounts.list.some((a) => a.id === id)) return { error: 'Аккаунт не найден' }
  await switchAccount(id)
  return { ok: true }
})

ipcMain.handle('wa:addAccount', async () => {
  const id = 'a' + Date.now().toString(36)
  accounts.list.push({ id, name: 'Новый аккаунт', phone: '' })
  saveAccounts()
  await switchAccount(id)
  return { ok: true, id }
})

ipcMain.handle('wa:removeAccount', async (_e, id) => {
  if (!accounts.list.some((a) => a.id === id)) return { error: 'Аккаунт не найден' }
  if (id === accounts.active) {
    try { if (state.status === 'open') await sock.logout() } catch (e) { log('logout: ' + e.message) }
    if (state.status !== 'loggedOut') { state.status = 'loggedOut'; resetSession() }
    return { ok: true }
  }
  if (accounts.list.length < 2) return { error: 'Нельзя удалить единственный аккаунт' }
  const dir = accountDir(id)
  try {
    if (id === 'a1') {
      rmSync(path.join(dir, 'auth'), { recursive: true, force: true })
      rmSync(path.join(dir, 'media'), { recursive: true, force: true })
      rmSync(path.join(dir, 'cache.json'), { force: true })
    } else rmSync(dir, { recursive: true, force: true })
  } catch (e) { log('удаление аккаунта: ' + e.message) }
  accounts.list = accounts.list.filter((a) => a.id !== id)
  saveAccounts()
  return { ok: true }
})

// ---------- IPC: фон чата ----------
const wallpaperFile = () => path.join(app.getPath('userData'), 'wallpaper.jpg')
const wallpaperUrl = () => {
  try { return 'data:image/jpeg;base64,' + readFileSync(wallpaperFile()).toString('base64') } catch { return '' }
}
ipcMain.handle('wa:wallpaperGet', () => wallpaperUrl())
ipcMain.handle('wa:wallpaperPick', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Выберите картинку для фона',
    properties: ['openFile'],
    filters: [{ name: 'Изображения', extensions: ['jpg', 'jpeg', 'png', 'webp', 'bmp', 'gif'] }],
  })
  if (r.canceled || !r.filePaths.length) return { canceled: true }
  try {
    let img = nativeImage.createFromPath(r.filePaths[0])
    if (img.isEmpty()) return { error: 'Не удалось прочитать картинку' }
    const { width } = img.getSize()
    if (width > 1920) img = img.resize({ width: 1920, quality: 'best' })
    writeFileSync(wallpaperFile(), img.toJPEG(88))
    return { url: wallpaperUrl() }
  } catch (e) {
    return { error: e.message }
  }
})
ipcMain.handle('wa:wallpaperClear', () => { try { rmSync(wallpaperFile(), { force: true }) } catch {} return { ok: true } })

// ---------- IPC: настройки ----------
ipcMain.handle('wa:settingsGet', () => settings)
ipcMain.handle('wa:settingsSet', (_e, patch) => {
  for (const k of Object.keys(DEFAULTS)) if (k in patch) settings[k] = patch[k]
  try { writeFileSync(settingsFile(), JSON.stringify(settings, null, 2)) } catch (e) { log('настройки: ' + e.message) }
  applySettings()
  return settings
})

const PRIVACY_FN = {
  last: 'updateLastSeenPrivacy', online: 'updateOnlinePrivacy', profile: 'updateProfilePicturePrivacy',
  status: 'updateStatusPrivacy', readreceipts: 'updateReadReceiptsPrivacy', groupadd: 'updateGroupsAddPrivacy', calladd: 'updateCallPrivacy',
}

ipcMain.handle('wa:privacyGet', async () => {
  if (state.status !== 'open') return { error: 'Нет подключения к WhatsApp' }
  try {
    const p = await sock.fetchPrivacySettings(true)
    let blocked = []
    try { blocked = (await sock.fetchBlocklist()) || [] } catch {}
    return {
      p,
      disappearing: settings.disappearing || 0,
      blocked: blocked.filter(Boolean).map((j) => ({ jid: j, name: displayName(state.chats.get(canon(j))) || shortJid(j) })),
    }
  } catch (e) {
    return { error: e.message }
  }
})

ipcMain.handle('wa:privacySet', async (_e, { key, value }) => {
  if (state.status !== 'open') return { error: 'Нет подключения к WhatsApp' }
  try {
    if (key === 'disappearing') {
      await sock.updateDefaultDisappearingMode(Number(value))
      settings.disappearing = Number(value)
      writeFileSync(settingsFile(), JSON.stringify(settings, null, 2))
    } else if (PRIVACY_FN[key]) await sock[PRIVACY_FN[key]](value)
    else return { error: 'Неизвестная настройка' }
    return { ok: true }
  } catch (e) {
    return { error: e.message }
  }
})

ipcMain.handle('wa:unblock', async (_e, jid) => {
  if (state.status !== 'open') return { error: 'Нет подключения к WhatsApp' }
  try { await sock.updateBlockStatus(jid, 'unblock'); return { ok: true } } catch (e) { return { error: e.message } }
})

ipcMain.handle('wa:setAbout', async (_e, text) => {
  if (state.status !== 'open') return { error: 'Нет подключения к WhatsApp' }
  const value = String(text || '').slice(0, 139)
  try {
    await sock.updateProfileStatus(value)
    // проверяем, что WhatsApp действительно принял новый текст
    await new Promise((r) => setTimeout(r, 1500))
    const res = await sock.fetchStatus(jidNormalizedUser(state.me.id)).catch(() => null)
    const cur = Array.isArray(res) ? res[0]?.status?.status : res?.status
    if (typeof cur === 'string' && cur !== value) return { error: 'WhatsApp не применил новый текст «О себе». Измените его на телефоне.' }
    return { ok: true }
  } catch (e) {
    return { error: e.message }
  }
})

ipcMain.handle('wa:logout', async () => {
  try { if (state.status === 'open') await sock.logout() } catch (e) { log('logout: ' + e.message) }
  if (state.status !== 'loggedOut') { state.status = 'loggedOut'; resetSession() } // на случай, если событие закрытия не пришло
  return { ok: true }
})

ipcMain.handle('wa:openUrl', (_e, url) => {
  if (!/^https:\/\/(faq|www)\.whatsapp\.com\//.test(String(url))) return { error: 'Недопустимая ссылка' }
  return shell.openExternal(url).then(() => ({ ok: true }))
})

// ---------- присутствие: в сети / печатает / был(а) в сети ----------
let watchJid = null
function setOnline(on) {
  if (state.status === 'open' && sock) sock.sendPresenceUpdate(on ? 'available' : 'unavailable').catch(() => {})
}

ipcMain.handle('wa:presence', async (_e, jid) => {
  watchJid = jid
  if (state.status === 'open' && sock && jid && !isGroup(jid)) {
    setOnline(true)
    try {
      await sock.presenceSubscribe(jid)
    } catch {}
  }
  return state.presence.get(jid) ?? null
})

// ---------- IPC: медиа ----------
const safeName = (n) => String(n).replace(/[\\/:*?"<>|]/g, '_')
function uniquePath(dir, name) {
  const ext = path.extname(name)
  const base = path.basename(name, ext)
  let p = path.join(dir, name)
  for (let i = 1; existsSync(p); i++) p = path.join(dir, `${base} (${i})${ext}`)
  return p
}
const DEFAULT_MIME = { image: 'image/jpeg', video: 'video/mp4', audio: 'audio/ogg', sticker: 'image/webp' }

// Скачать файл. Ссылки WhatsApp живут недолго, поэтому при ошибке просим телефон загрузить файл заново
async function fetchMedia(item, jid) {
  const key = keyOf(item, jid)
  const msg = { key, message: { [item.media.kind]: item.raw } }
  const opts = { logger, reuploadRequest: sock.updateMediaMessage }
  try {
    return await downloadMediaMessage(msg, 'buffer', {}, opts)
  } catch (first) {
    log('ссылка на файл устарела, запрашиваем повторную загрузку: ' + String(first?.message).slice(0, 120))
    const updated = await sock.updateMediaMessage(msg)
    const sub = updated?.message?.[item.media.kind]
    const buf = await downloadMediaMessage(updated, 'buffer', {}, opts)
    if (sub) {
      item.raw = { ...item.raw, url: sub.url, directPath: sub.directPath, mediaKey: sub.mediaKey ?? item.raw.mediaKey }
      scheduleSave()
    }
    return buf
  }
}

// скачать файл: фото, видео, аудио и стикеры отдаём окну, документы сохраняем в «Загрузки»
ipcMain.handle('wa:media', async (_e, { jid, id }) => {
  const item = state.messages.get(jid)?.find((x) => x.id === id)
  if (!item?.media) return { error: 'У сообщения нет вложения' }
  const cacheable = item.media.type === 'image' || item.media.type === 'sticker'
  const cachePath = path.join(accountDir(), 'media', safeName(id) + '.bin')
  if (cacheable && existsSync(cachePath)) {
    try { return { bytes: readFileSync(cachePath), mime: item.media.mime || DEFAULT_MIME[item.media.type] } } catch {}
  }
  if (!item.raw) return { error: 'Нет данных для загрузки. Нажмите «Загрузить более ранние сообщения» в этом чате.' }
  if (state.status !== 'open') return { error: 'Нет подключения к WhatsApp' }
  try {
    const buf = await fetchMedia(item, jid)
    if (item.media.type === 'document') {
      const dir = app.getPath('downloads')
      const file = uniquePath(dir, safeName(item.media.fileName || `document-${id}`))
      writeFileSync(file, buf)
      shell.showItemInFolder(file)
      return { saved: file }
    }
    if (cacheable) {
      try { mkdirSync(path.dirname(cachePath), { recursive: true }); writeFileSync(cachePath, buf) } catch {}
    }
    return { bytes: buf, mime: item.media.mime || DEFAULT_MIME[item.media.type] }
  } catch (e) {
    log('загрузка файла: ' + String(e?.message).slice(0, 300))
    return {
      error: 'Файл больше недоступен: он удалён с серверов WhatsApp, а телефон не смог загрузить его заново. Откройте этот чат на телефоне и попробуйте ещё раз.',
    }
  }
})

// ---------- IPC: аватарки и профили ----------
async function downloadAsDataUrl(url) {
  const res = await fetch(url)
  if (!res.ok) throw new Error('http ' + res.status)
  const buf = Buffer.from(await res.arrayBuffer())
  return `data:${res.headers.get('content-type') || 'image/jpeg'};base64,${buf.toString('base64')}`
}

// не больше 3 запросов фото одновременно, чтобы WhatsApp не ограничил частоту
const avatarInflight = new Map()
const avatarWaiters = []
let avatarActive = 0
async function acquireAvatarSlot() {
  if (avatarActive >= 3) await new Promise((resolve) => avatarWaiters.push(resolve))
  avatarActive++
}
function releaseAvatarSlot() {
  avatarActive--
  avatarWaiters.shift()?.()
}

async function getAvatar(jid) {
  if (!jid) return ''
  if (state.avatars.has(jid)) return state.avatars.get(jid)
  if (state.status !== 'open' || !sock) return ''
  if (avatarInflight.has(jid)) return avatarInflight.get(jid)
  const task = (async () => {
    await acquireAvatarSlot()
    try {
      const url = await sock.profilePictureUrl(jid, 'preview')
      if (!url) {
        state.avatars.set(jid, '')
        return ''
      }
      const data = await downloadAsDataUrl(url)
      state.avatars.set(jid, data)
      scheduleSave()
      return data
    } catch (e) {
      // нет фото или оно скрыто настройками приватности — запоминаем, чтобы не спрашивать снова
      if (/item-not-found|not-authorized|forbidden|401|404/i.test(String(e?.message))) state.avatars.set(jid, '')
      return ''
    } finally {
      releaseAvatarSlot()
      avatarInflight.delete(jid)
    }
  })()
  avatarInflight.set(jid, task)
  return task
}

ipcMain.handle('wa:avatar', (_e, jid) => getAvatar(jid))

// бизнес-профиль: null — обычный аккаунт, undefined — не удалось узнать
async function getBusiness(jid) {
  if (!jid || isGroup(jid)) return null
  if (state.business.has(jid)) return state.business.get(jid)
  if (state.status !== 'open' || !sock) return undefined
  try {
    const b = await sock.getBusinessProfile(jid)
    const has = b && (b.description || b.category || b.email || b.address || b.website?.length)
    const value = has
      ? {
          description: b.description || '',
          category: b.category || '',
          email: b.email || '',
          address: b.address || '',
          website: b.website || [],
          timezone: b.business_hours?.timezone || '',
          hours: b.business_hours?.config || b.business_hours?.business_config || [],
        }
      : null
    state.business.set(jid, value)
    scheduleSave()
    return value
  } catch {
    return undefined
  }
}

ipcMain.handle('wa:business', async (_e, jid) => {
  const b = await getBusiness(jid)
  return b ? { isBusiness: true, category: b.category } : { isBusiness: false }
})

// общие файлы чата: фото/видео, документы и ссылки
function buildGallery(jid) {
  const list = state.messages.get(jid) ?? []
  const g = { media: [], docs: [], links: [], counts: { image: 0, video: 0, audio: 0, document: 0, links: 0 } }
  for (let i = list.length - 1; i >= 0; i--) {
    const m = list[i]
    const t = m.media?.type
    if (t === 'image' || t === 'video') {
      g.counts[t]++
      if (g.media.length < 90) g.media.push({ id: m.id, type: t, thumb: m.media.thumb, time: m.time, seconds: m.media.seconds })
    } else if (t === 'document') {
      g.counts.document++
      if (g.docs.length < 50) g.docs.push({ id: m.id, name: m.media.fileName || 'Документ', size: m.media.size, time: m.time })
    } else if (t === 'audio') {
      g.counts.audio++
    }
    const urls = (m.caption || m.text || '').match(/https?:\/\/[^\s]+/g)
    if (urls) {
      for (const url of urls) {
        g.counts.links++
        if (g.links.length < 50) g.links.push({ url, time: m.time })
      }
    }
  }
  return g
}

// полный профиль контакта, группы или свой (если jid не передан)
ipcMain.handle('wa:profile', async (_e, jid) => {
  const own = !jid
  const target = own ? (state.me?.id ? jidNormalizedUser(state.me.id) : null) : jid
  if (!target) return { error: 'Нет данных профиля' }
  const chat = state.chats.get(target)
  const group = isGroup(target)
  const profile = {
    jid: target,
    isGroup: group,
    isMe: own,
    name: own ? state.me?.name || 'Вы' : displayName(chat) || shortJid(target),
    realName: own ? state.me?.name || '' : chat?.name || '',
    alias: chat?.alias || '',
    number: group ? '' : shortJid(target),
    about: '',
    aboutSetAt: 0,
    avatar: '',
    business: null,
    group: null,
    gallery: own ? null : buildGallery(target),
  }
  if (state.status === 'open' && sock) {
    if (target.endsWith('@lid')) {
      // скрытый номер: пробуем узнать настоящий телефон
      profile.number = ''
      try {
        const pn = await sock.signalRepository?.lidMapping?.getPNForLID?.(target)
        if (pn) profile.number = shortJid(pn)
      } catch {}
    }
    try {
      if (group) {
        const meta = await sock.groupMetadata(target)
        profile.name = displayName(chat) || meta.subject || profile.name
        profile.realName = meta.subject || profile.realName
        const resolve = (p) => {
          const known = state.chats.get(p.id) || (p.phoneNumber && state.chats.get(p.phoneNumber))
          const phone = p.phoneNumber || (p.id.endsWith('@s.whatsapp.net') ? p.id : '')
          return {
            jid: phone || p.id,
            name: displayName(known) || (phone ? '+' + shortJid(phone) : 'Участник'),
            admin: p.admin || '',
          }
        }
        profile.group = {
          description: meta.desc || '',
          created: meta.creation ? Number(meta.creation) * 1000 : 0,
          owner: meta.owner ? resolve({ id: meta.owner, phoneNumber: meta.ownerPn }).name : '',
          total: meta.participants?.length ?? 0,
          participants: (meta.participants || []).slice(0, 200).map(resolve),
        }
      } else {
        const res = await sock.fetchStatus(target)
        const item = Array.isArray(res) ? res[0] : res
        const st = item?.status
        profile.about = (typeof st === 'string' ? st : st?.status) || ''
        const at = st?.setAt
        if (at) profile.aboutSetAt = new Date(at).getTime() || 0
      }
    } catch {}
    if (!group && !own) {
      const b = await getBusiness(target)
      if (b) profile.business = b
    }
    try {
      const url = await sock.profilePictureUrl(target, 'image')
      if (url) profile.avatar = await downloadAsDataUrl(url)
    } catch {}
  }
  if (!profile.avatar) profile.avatar = await getAvatar(target)
  return profile
})

// ---------- окно ----------
function createWindow() {
  win = new BrowserWindow({
    width: 1100,
    height: 720,
    minWidth: 760,
    minHeight: 500,
    title: 'GWhatsApp',
    icon: path.join(__dirname, 'public', 'icon.png'),
    backgroundColor: '#0b141a',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  })
  // как в WhatsApp Web: пока окно активно — мы «в сети», иначе уведомления идут на телефон
  win.on('focus', () => setOnline(true))
  win.on('blur', () => setOnline(false))
  // ссылки из сообщений открываем в обычном браузере, а не внутри приложения
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e, url) => {
    if (url.startsWith('file:')) return
    e.preventDefault()
    if (/^https?:\/\//i.test(url)) shell.openExternal(url)
  })
  // закрытие окна сворачивает приложение в трей, как в WhatsApp для Windows
  win.on('close', (e) => {
    if (quitting || !settings.tray) return
    e.preventDefault()
    win.hide()
    ensureTray()
  })
  win.webContents.on('did-finish-load', applySettings)
  win.loadFile(path.join(__dirname, 'public', 'index.html'))
}

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) app.quit()
app.on('second-instance', showWin)

app.whenReady().then(() => {
  if (!gotLock) return
  loadSettings()
  loadAccounts()
  loadCache()
  createWindow()
  connectWhatsApp().catch((e) => log('Ошибка запуска: ' + (e?.stack || e)))
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => app.quit())
app.on('before-quit', () => {
  quitting = true
  clearTimeout(saveTimer)
  saveCache()
})

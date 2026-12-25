// Booker background worker: schedules checks, opens each movie page in your own Chrome,
// reads the showtimes, compares them with the last check and sends alerts.
import { extractShows } from './extractor.js';
import {
  parseMovieUrl, urlForDate, showKey, matchesFilter, groupByVenue,
  formatDate, escapeHtml, newId, datePassed,
} from './util.js';

const DEFAULT_SETTINGS = {
  telegramToken: '',
  telegramChats: [], // [{ id, name }] — every chat here gets alerts and may send commands
  resendKey: '',
  emailTo: '',
  emailFrom: 'Booker <onboarding@resend.dev>',
  desktop: true,
  openMode: 'minimized', // 'minimized' window or background 'tab'
};
const MIN_INTERVAL = 2;
const TG_POLL = 'tg-poll';
const WATCH_PREFIX = 'watch:';

// ---------- storage ----------
async function getState() {
  const { watches = {}, settings = {} } = await chrome.storage.local.get(['watches', 'settings']);
  return { watches, settings: { ...DEFAULT_SETTINGS, ...settings } };
}
const saveWatches = (watches) => chrome.storage.local.set({ watches });

// Telegram chats that receive alerts. Older versions stored a single telegramChatId.
function telegramChats(settings) {
  const list = Array.isArray(settings.telegramChats) ? settings.telegramChats.filter((c) => c && c.id) : [];
  if (!list.length && settings.telegramChatId) {
    String(settings.telegramChatId).split(',').map((x) => x.trim()).filter(Boolean).forEach((id) => list.push({ id, name: '' }));
  }
  return list.map((c) => ({ id: String(c.id), name: c.name || '' }));
}
const telegramReady = (settings) => !!(settings.telegramToken && telegramChats(settings).length);
const chatLabel = (c) => c.name || c.id;

// Which Telegram chats a watch alerts. No list (or an empty one) means everyone in Alert settings,
// including people added later.
function recipientsFor(settings, w) {
  const all = telegramChats(settings);
  if (!w || !Array.isArray(w.recipients) || !w.recipients.length) return all;
  const ids = new Set(w.recipients.map(String));
  return all.filter((c) => ids.has(c.id));
}
const watchVisibleTo = (settings, w, chatId) => recipientsFor(settings, w).some((c) => c.id === String(chatId));
const cleanRecipients = (r) => (Array.isArray(r) ? [...new Set(r.map(String).filter(Boolean))] : null);

function describeChat(c) {
  const name = c.title || [c.first_name, c.last_name].filter(Boolean).join(' ') || c.username || '';
  return { id: String(c.id), name, type: c.type || '' };
}

// Chats that messaged the bot but aren't added yet, so "Detect chats" can offer them later.
async function rememberChat(chat) {
  const { tgSeenChats = {} } = await chrome.storage.local.get('tgSeenChats');
  tgSeenChats[String(chat.id)] = { ...describeChat(chat), at: Date.now() };
  const recent = Object.values(tgSeenChats).sort((a, b) => b.at - a.at).slice(0, 20);
  await chrome.storage.local.set({ tgSeenChats: Object.fromEntries(recent.map((c) => [c.id, c])) });
}

// Every change goes through one queue so checks, popup actions and Telegram commands never overwrite each other.
let queue = Promise.resolve();
function enqueue(fn) {
  const run = queue.then(() => fn());
  queue = run.catch((e) => console.warn('[Booker]', e));
  return run;
}

// ---------- scheduling ----------
async function schedule(w, { soon = false } = {}) {
  const name = WATCH_PREFIX + w.id;
  if (!w.active) return chrome.alarms.clear(name);
  const period = Math.max(MIN_INTERVAL, Number(w.intervalMin) || 5);
  await chrome.alarms.create(name, { delayInMinutes: soon ? 0.1 : period, periodInMinutes: period });
}

async function syncAlarms() {
  const { watches, settings } = await getState();
  const existing = new Set((await chrome.alarms.getAll()).map((a) => a.name));
  for (const w of Object.values(watches)) {
    if (w.active && !existing.has(WATCH_PREFIX + w.id)) await schedule(w);
    if (!w.active && existing.has(WATCH_PREFIX + w.id)) await chrome.alarms.clear(WATCH_PREFIX + w.id);
  }
  for (const name of existing) {
    if (name.startsWith(WATCH_PREFIX) && !watches[name.slice(WATCH_PREFIX.length)]) await chrome.alarms.clear(name);
  }
  if (telegramReady(settings)) {
    if (!existing.has(TG_POLL)) await chrome.alarms.create(TG_POLL, { delayInMinutes: 0.2, periodInMinutes: 1 });
  } else {
    await chrome.alarms.clear(TG_POLL);
  }
  await updateBadge();
}

async function updateBadge() {
  const { watches } = await getState();
  const n = Object.values(watches).filter((w) => w.active).length;
  await chrome.action.setBadgeText({ text: n ? String(n) : '' });
  await chrome.action.setBadgeBackgroundColor({ color: '#c2410c' });
}

// Stops every watch whose date is over, and tells the people who were getting its alerts.
// Must run inside the queue, like everything else that changes watches.
async function stopPassedWatches() {
  const { watches, settings } = await getState();
  const ended = Object.values(watches).filter((w) => w.active && datePassed(w.date));
  if (!ended.length) return [];
  for (const w of ended) {
    w.active = false;
    w.ended = 'date-passed';
    w.endedAt = Date.now();
  }
  await saveWatches(watches);
  for (const w of ended) {
    await chrome.alarms.clear(WATCH_PREFIX + w.id);
    if (!settings.telegramToken) continue;
    const text = `⏹ Stopped watching ${w.title}: ${formatDate(w.date)} has passed.`;
    await Promise.allSettled(recipientsFor(settings, w).map((chat) =>
      tg(settings, 'sendMessage', { chat_id: chat.id, text, disable_notification: true })));
  }
  await updateBadge();
  return ended.map((w) => w.id);
}
const passedMessage = (w) => `${formatDate(w.date)} has passed, so there is nothing left to watch. Add the movie again with a new date.`;

function startUp() {
  enqueue(stopPassedWatches).catch(() => {}).then(() => syncAlarms());
}
chrome.runtime.onInstalled.addListener(startUp);
chrome.runtime.onStartup.addListener(startUp);
chrome.storage.onChanged.addListener((changes) => {
  if (changes.settings) syncAlarms();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === TG_POLL) enqueue(pollTelegram);
  else if (alarm.name.startsWith(WATCH_PREFIX)) enqueue(() => checkWatch(alarm.name.slice(WATCH_PREFIX.length)));
});

// ---------- loading the page in your browser ----------
function waitForLoad(tabId, timeoutMs) {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(listener);
      resolve();
    };
    const listener = (id, info) => {
      if (id === tabId && info.status === 'complete') done();
    };
    const timer = setTimeout(done, timeoutMs);
    chrome.tabs.onUpdated.addListener(listener);
    chrome.tabs.get(tabId).then((t) => t.status === 'complete' && done()).catch(done);
  });
}

async function loadAndExtract(url, date, openMode) {
  let windowId = null;
  let tabId = null;
  try {
    if (openMode === 'tab') {
      const [win] = await chrome.windows.getAll({ windowTypes: ['normal'] });
      if (win) tabId = (await chrome.tabs.create({ url, active: false, windowId: win.id })).id;
    }
    if (tabId == null) {
      const win = await chrome.windows.create({ url, focused: false, state: 'minimized' });
      windowId = win.id;
      tabId = win.tabs[0].id;
    }
    await waitForLoad(tabId, 45000);
    // Give redirects (e.g. a date that is not open yet) a moment to settle.
    await new Promise((r) => setTimeout(r, 1500));
    let result;
    for (let attempt = 0; attempt < 2 && !result; attempt++) {
      try {
        const [inj] = await chrome.scripting.executeScript({
          target: { tabId },
          world: 'MAIN',
          func: extractShows,
          args: [{ date: date || '', timeoutMs: 30000 }],
        });
        result = inj && inj.result;
        if (result && result.settling && attempt === 0) {
          // The page may be about to reload itself with the right data; look once more.
          result = undefined;
          await new Promise((r) => setTimeout(r, 4000));
          await waitForLoad(tabId, 15000);
        }
      } catch (e) {
        // The page navigated while we were reading it; wait and try once more.
        if (attempt === 1) throw e;
        await waitForLoad(tabId, 20000);
      }
    }
    if (!result || !result.ready) {
      return {
        ok: false,
        challenge: !!(result && result.challenge),
        error: result && result.challenge
          ? 'The site is showing a "verify you are human" check.'
          : (result && result.error) || 'The page did not show any showtime data.',
        fix: (result && result.fix) || '',
      };
    }
    return { ok: true, ...result };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  } finally {
    if (windowId != null) chrome.windows.remove(windowId).catch(() => {});
    else if (tabId != null) chrome.tabs.remove(tabId).catch(() => {});
  }
}

// ---------- the check ----------
async function checkWatch(id, { manual = false } = {}) {
  const { watches, settings } = await getState();
  const w = watches[id];
  if (!w || (!w.active && !manual)) return;
  if (datePassed(w.date)) {
    // The day is over: stop instead of opening the page again.
    if (w.active) await stopPassedWatches();
    else if (manual) throw new Error(passedMessage(w));
    return;
  }

  const r = await loadAndExtract(w.url, w.date, settings.openMode);
  w.lastCheck = Date.now();

  if (!r.ok) {
    w.failCount = (w.failCount || 0) + 1;
    w.lastStatus = r.challenge ? 'verify' : 'error';
    w.lastError = [r.error, r.fix].filter(Boolean).join(' ');
    await saveWatches(watches);
    if (w.failCount >= 3 && !w.failNotified) {
      w.failNotified = true;
      await saveWatches(watches);
      await notify(settings, w, problemMessage(w, r));
    }
    return;
  }

  const shows = r.shows.filter((s) => matchesFilter(s, w.cinemaFilter));
  const known = new Set(w.known || []);
  const firstCheck = !w.baselined;
  const added = shows.filter((s) => !known.has(showKey(s)));
  shows.forEach((s) => known.add(showKey(s)));

  Object.assign(w, {
    known: [...known],
    lastShows: shows,
    lastStatus: r.dateOpen === false && !shows.length ? 'not-open' : shows.length ? 'ok' : 'no-shows',
    lastError: '',
    failCount: 0,
    failNotified: false,
    baselined: true,
  });
  if (added.length && !firstCheck) {
    w.lastChange = Date.now();
    w.alerts = (w.alerts || 0) + 1;
  }
  await saveWatches(watches);

  if (firstCheck) await notify(settings, w, startMessage(w, shows), { quiet: true });
  else if (added.length) await notify(settings, w, newShowsMessage(w, added, shows));
}

// ---------- messages ----------
const label = (w) => `${w.city ? `${w.city} · ` : ''}${formatDate(w.date)}`;

function venueLinesHtml(shows, max = 25) {
  const out = [];
  let count = 0;
  for (const [venue, list] of groupByVenue(shows)) {
    if (count >= max) { out.push('…and more on the booking page'); break; }
    const times = list.map((s) => `${escapeHtml(s.time)}${s.screen ? ` <i>(${escapeHtml(s.screen)})</i>` : ''}`).join(' · ');
    out.push(`<b>${escapeHtml(venue)}</b>\n${times}`);
    count++;
  }
  return out.join('\n\n');
}

function venueLinesText(shows) {
  return [...groupByVenue(shows)].map(([v, list]) => `${v}: ${list.map((s) => s.time).join(', ')}`).join('\n');
}

function newShowsMessage(w, added, all) {
  const venues = new Set(added.map((s) => s.venue)).size;
  return {
    title: `🎟 ${added.length} new show${added.length > 1 ? 's' : ''}: ${w.title}`,
    subtitle: `${w.site} · ${label(w)}`,
    html: `<b>🎟 ${added.length} new show${added.length > 1 ? 's' : ''} for ${escapeHtml(w.title)}</b>\n${escapeHtml(w.site)} · ${escapeHtml(label(w))}\n\n${venueLinesHtml(added)}\n\n<i>${all.length} shows across ${new Set(all.map((s) => s.venue)).size} cinemas now listed.</i>`,
    text: venueLinesText(added),
    summary: `${added.length} new at ${venues} cinema${venues > 1 ? 's' : ''}`,
  };
}

function startMessage(w, shows) {
  const venues = new Set(shows.map((s) => s.venue)).size;
  const body = shows.length
    ? `Right now there are ${shows.length} shows at ${venues} cinema${venues > 1 ? 's' : ''}:\n\n${venueLinesHtml(shows, 10)}\n\nI'll message you when new ones are added.`
    : w.lastStatus === 'not-open'
      ? `Bookings for ${escapeHtml(formatDate(w.date))} aren't open yet${w.cinemaFilter ? ' (for your cinemas)' : ''}. I'll message you as soon as shows appear.`
      : `No shows are listed yet${w.cinemaFilter ? ' for your cinemas' : ''}. I'll message you as soon as they appear.`;
  return {
    title: `👀 Watching ${w.title}`,
    subtitle: `${w.site} · ${label(w)}`,
    html: `<b>👀 Now watching ${escapeHtml(w.title)}</b>\n${escapeHtml(w.site)} · ${escapeHtml(label(w))} · every ${w.intervalMin} min\n\n${body}`,
    text: shows.length ? `${shows.length} shows listed now. Checking every ${w.intervalMin} min.` : `No shows yet. Checking every ${w.intervalMin} min.`,
    summary: 'watching',
  };
}

function problemMessage(w, r) {
  const fix = r.fix
    ? r.fix
    : r.challenge
    ? 'Open the movie page in Chrome once and complete the check yourself; Booker will carry on after that.'
    : 'Booker will keep trying. If this continues, open the page to check it still works, or remove and re-add it.';
  return {
    title: `⚠️ Can't read ${w.title}`,
    subtitle: `${w.site} · ${label(w)}`,
    html: `<b>⚠️ Booker can't read the ${escapeHtml(w.site)} page for ${escapeHtml(w.title)}</b>\n${escapeHtml(r.error || '')}\n\n${escapeHtml(fix)}`,
    text: `${r.error || 'Check failed'} ${fix}`,
    summary: 'problem',
  };
}

// ---------- delivery ----------
async function notify(settings, w, msg, { quiet = false } = {}) {
  const errors = [];
  for (const chat of settings.telegramToken ? recipientsFor(settings, w) : []) {
    try {
      await tg(settings, 'sendMessage', {
        chat_id: chat.id,
        text: msg.html.slice(0, 4000),
        parse_mode: 'HTML',
        disable_web_page_preview: true,
        disable_notification: quiet,
        reply_markup: {
          inline_keyboard: [[
            { text: '🎫 Open booking page', url: w.url },
            { text: '⏹ Stop watching', callback_data: `stop:${w.id}` },
          ]],
        },
      });
    } catch (e) {
      const why = /initiate conversation|chat not found|blocked by the user/i.test(e.message)
        ? "hasn't pressed Start in your bot (or has blocked it)"
        : e.message;
      errors.push(`Telegram (${chatLabel(chat)}): ${why}`);
    }
  }
  if (settings.resendKey && settings.emailTo && !quiet) {
    try { await sendEmail(settings, w, msg); } catch (e) { errors.push(`Email: ${e.message}`); }
  }
  if (settings.desktop) {
    chrome.notifications.create(`w:${w.id}:${Date.now()}`, {
      type: 'basic',
      iconUrl: 'icons/icon128.png',
      title: msg.title,
      message: msg.text.slice(0, 250) || msg.subtitle,
      contextMessage: msg.subtitle,
      buttons: [{ title: 'Open booking page' }, { title: 'Stop watching' }],
      requireInteraction: !quiet,
      priority: 2,
    });
  }
  await chrome.storage.local.set({ lastDeliveryError: errors.join(' | '), lastDeliveryAt: Date.now() });
  if (errors.length) console.warn('[Booker] delivery problems:', errors);
  return errors;
}

async function tg(settings, method, body) {
  const res = await fetch(`https://api.telegram.org/bot${settings.telegramToken}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {}),
  });
  const json = await res.json().catch(() => ({}));
  if (!json.ok) throw new Error(json.description || `HTTP ${res.status}`);
  return json.result;
}

async function sendEmail(settings, w, msg) {
  const html = `<div style="font-family:system-ui,sans-serif;font-size:15px;line-height:1.5">
    ${msg.html.replace(/\n/g, '<br>')}
    <p><a href="${escapeHtml(w.url)}" style="display:inline-block;background:#c2410c;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none">Open booking page</a></p>
    <p style="color:#777;font-size:12px">Sent by Booker. Stop this watch from the Booker extension or the Telegram bot.</p></div>`;
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${settings.resendKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: settings.emailFrom || DEFAULT_SETTINGS.emailFrom,
      to: settings.emailTo.split(',').map((s) => s.trim()).filter(Boolean),
      subject: `${msg.title} (${msg.subtitle})`,
      html,
    }),
  });
  if (!res.ok) {
    const j = await res.json().catch(() => ({}));
    throw new Error(j.message || `HTTP ${res.status}`);
  }
}

chrome.notifications.onButtonClicked.addListener((nid, idx) => {
  const id = nid.split(':')[1];
  chrome.notifications.clear(nid);
  if (idx === 0) openWatch(id);
  else enqueue(() => setActive(id, false));
});
chrome.notifications.onClicked.addListener((nid) => {
  chrome.notifications.clear(nid);
  openWatch(nid.split(':')[1]);
});
async function openWatch(id) {
  const { watches } = await getState();
  if (watches[id]) chrome.tabs.create({ url: watches[id].url });
}

// ---------- watch management ----------
async function addWatch({ url, date, intervalMin, cinemaFilter, recipients }) {
  const info = parseMovieUrl(url);
  const chosenDate = date || info.date || '';
  if (info.dateRequired && !chosenDate) throw new Error('Pick the date you want — PVR INOX links do not include one.');
  if (datePassed(chosenDate)) throw new Error(`${formatDate(chosenDate)} has already passed. Pick today or a later date.`);
  const { watches } = await getState();
  const w = {
    id: newId(),
    site: info.site,
    title: info.title,
    city: info.city,
    date: chosenDate,
    url: urlForDate(info, chosenDate),
    intervalMin: Math.max(MIN_INTERVAL, Number(intervalMin) || 5),
    cinemaFilter: (cinemaFilter || '').trim(),
    recipients: cleanRecipients(recipients), // null = everyone
    active: true,
    createdAt: Date.now(),
    known: [],
  };
  watches[w.id] = w;
  await saveWatches(watches);
  await schedule(w);
  await updateBadge();
  return w;
}

async function setActive(id, active, by = '') {
  const { watches, settings } = await getState();
  const w = watches[id];
  if (!w) return null;
  if (active && datePassed(w.date)) throw new Error(passedMessage(w));
  w.active = active;
  if (active) {
    w.failCount = 0;
    delete w.ended;
    delete w.endedAt;
  }
  await saveWatches(watches);
  await schedule(w, { soon: active });
  await updateBadge();
  if (!active && settings.telegramToken) {
    const text = `⏹ Stopped watching ${w.title} (${formatDate(w.date)})${by ? ` — stopped by ${by}` : ''}.`;
    for (const chat of recipientsFor(settings, w)) tg(settings, 'sendMessage', { chat_id: chat.id, text }).catch(() => {});
  }
  return w;
}

async function removeWatch(id) {
  const { watches } = await getState();
  delete watches[id];
  await saveWatches(watches);
  await chrome.alarms.clear(WATCH_PREFIX + id);
  await updateBadge();
}

async function updateWatch(id, patch) {
  const { watches } = await getState();
  const w = watches[id];
  if (!w) return null;
  if (patch.intervalMin) w.intervalMin = Math.max(MIN_INTERVAL, Number(patch.intervalMin));
  if ('recipients' in patch) w.recipients = cleanRecipients(patch.recipients);
  if (typeof patch.cinemaFilter === 'string' && patch.cinemaFilter.trim() !== w.cinemaFilter) {
    w.cinemaFilter = patch.cinemaFilter.trim();
    w.baselined = false; // re-baseline so the filter change doesn't trigger a burst of "new" alerts
    w.known = [];
  }
  await saveWatches(watches);
  await schedule(w);
  return w;
}

// ---------- Telegram commands (polled once a minute, no server needed) ----------
async function pollTelegram() {
  const { settings } = await getState();
  if (!telegramReady(settings)) return;
  const { tgOffset = 0 } = await chrome.storage.local.get('tgOffset');
  const updates = await tg(settings, 'getUpdates', { offset: tgOffset, timeout: 0, allowed_updates: ['message', 'callback_query'] });
  let next = tgOffset;
  for (const u of updates) {
    next = u.update_id + 1;
    try { await handleTelegramUpdate(settings, u); } catch (e) { console.warn('[Booker] telegram update', e); }
  }
  if (next !== tgOffset) await chrome.storage.local.set({ tgOffset: next });
}

async function handleTelegramUpdate(settings, u) {
  // Only chats added in Alert settings may control Booker; anyone else is ignored.
  const allowed = new Set(telegramChats(settings).map((c) => c.id));
  const chatOk = (chat) => chat && allowed.has(String(chat.id));
  const who = (from) => (from && (from.first_name || from.username)) || '';

  const incoming = (u.message && u.message.chat) || (u.callback_query && u.callback_query.message && u.callback_query.message.chat);
  if (incoming && !chatOk(incoming)) {
    await rememberChat(incoming);
    return;
  }

  if (u.callback_query) {
    const q = u.callback_query;
    if (!chatOk(q.message && q.message.chat)) return;
    const [action, id] = String(q.data || '').split(':');
    const { watches: all } = await getState();
    if (all[id] && !watchVisibleTo(settings, all[id], q.message.chat.id)) {
      await tg(settings, 'answerCallbackQuery', { callback_query_id: q.id, text: 'This movie no longer sends alerts to you' }).catch(() => {});
      return;
    }
    let note = 'Done';
    if (action === 'stop') note = (await setActive(id, false, who(q.from))) ? 'Stopped watching' : 'Already removed';
    if (action === 'resume') {
      try { note = (await setActive(id, true)) ? 'Watching again' : 'Not found'; } catch (e) { note = e.message.slice(0, 190); }
    }
    await tg(settings, 'answerCallbackQuery', { callback_query_id: q.id, text: note }).catch(() => {});
    return;
  }

  const m = u.message;
  if (!m || !chatOk(m.chat) || !m.text) return;
  const reply = (text) => tg(settings, 'sendMessage', { chat_id: m.chat.id, text, parse_mode: 'HTML', disable_web_page_preview: true });
  const [cmdRaw, ...args] = m.text.trim().split(/\s+/);
  const cmd = cmdRaw.toLowerCase().replace(/@.*$/, '');
  const { watches } = await getState();
  // Each chat only sees and controls the movies that alert it.
  const list = Object.values(watches)
    .filter((w) => watchVisibleTo(settings, w, m.chat.id))
    .sort((a, b) => a.createdAt - b.createdAt);
  const pick = (n) => list[Number(n) - 1];

  if (cmd === '/list' || cmd === '/start') {
    if (!list.length) return reply('No watches yet. Send /add followed by a movie page link.');
    return reply(list.map((w, i) => `${i + 1}. ${w.active ? '🟢' : '⏸'} <b>${escapeHtml(w.title)}</b> · ${escapeHtml(w.site)} · ${escapeHtml(formatDate(w.date))} · ${datePassed(w.date) ? 'date passed' : `${(w.lastShows || []).length} show${(w.lastShows || []).length === 1 ? '' : 's'}`}`).join('\n') + '\n\n/stop N · /resume N · /check N · /remove N');
  }
  if (cmd === '/add') {
    const url = args.find((a) => /^https?:\/\//.test(a));
    const date = args.find((a) => /^\d{4}-\d{2}-\d{2}$/.test(a)) || '';
    if (!url) return reply('Usage: /add &lt;movie page link&gt; [YYYY-MM-DD]');
    try {
      // A movie added from Telegram alerts only the chat that added it.
      const w = await addWatch({ url, date, intervalMin: 5, recipients: [String(m.chat.id)] });
      enqueue(() => checkWatch(w.id));
      return reply(`Added <b>${escapeHtml(w.title)}</b> (${escapeHtml(w.site)}, ${escapeHtml(formatDate(w.date))}). First check is running now.`);
    } catch (e) { return reply(`Couldn't add that: ${escapeHtml(e.message)}`); }
  }
  const w = pick(args[0]);
  if (['/stop', '/resume', '/check', '/remove'].includes(cmd) && !w) return reply('Which one? Send /list to see the numbers.');
  if (cmd === '/stop') { await setActive(w.id, false, who(m.from)); return; }
  if (['/resume', '/check'].includes(cmd) && datePassed(w.date)) return reply(escapeHtml(passedMessage(w)));
  if (cmd === '/resume') { await setActive(w.id, true); return reply(`▶️ Watching ${escapeHtml(w.title)} again.`); }
  if (cmd === '/remove') { await removeWatch(w.id); return reply(`🗑 Removed ${escapeHtml(w.title)}.`); }
  if (cmd === '/check') { enqueue(() => checkWatch(w.id, { manual: true })); return reply(`Checking ${escapeHtml(w.title)} now…`); }
  return reply('Commands: /list, /add &lt;link&gt; [YYYY-MM-DD], /stop N, /resume N, /check N, /remove N');
}

// ---------- messages from the popup and settings page ----------
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  const handlers = {
    add: async () => {
      const w = await addWatch(msg);
      enqueue(() => checkWatch(w.id)); // first check right away, in the background
      return w;
    },
    stop: () => setActive(msg.id, false),
    resume: () => setActive(msg.id, true),
    remove: () => removeWatch(msg.id),
    update: () => updateWatch(msg.id, msg.patch || {}),
    check: () => checkWatch(msg.id, { manual: true }),
    test: async () => {
      const { settings } = await getState();
      const fake = { id: 'test', title: 'Test alert', site: 'Booker', city: '', date: '', url: 'https://in.bookmyshow.com/', intervalMin: 5 };
      const errors = await notify(settings, fake, {
        title: '✅ Booker test alert',
        subtitle: 'Alerts are set up',
        html: '<b>✅ Booker test alert</b>\nIf you can read this, alerts reach you here.',
        text: 'If you can read this, alerts reach you here.',
      });
      return { errors };
    },
    detectChat: async () => {
      const { settings } = await getState();
      const token = msg.token || settings.telegramToken;
      const updates = await tg({ telegramToken: token }, 'getUpdates', { timeout: 0 });
      // Every distinct chat (person or group) that has messaged the bot recently, newest first.
      const found = new Map();
      for (const u of [...updates].reverse()) {
        const c = (u.message && u.message.chat) || (u.callback_query && u.callback_query.message && u.callback_query.message.chat);
        if (c && !found.has(String(c.id))) found.set(String(c.id), describeChat(c));
      }
      // Plus chats the once-a-minute command check already saw.
      const { tgSeenChats = {} } = await chrome.storage.local.get('tgSeenChats');
      for (const c of Object.values(tgSeenChats).sort((a, b) => b.at - a.at)) {
        if (!found.has(c.id)) found.set(c.id, { id: c.id, name: c.name, type: c.type });
      }
      if (!found.size) throw new Error('No messages found. Ask each person to open your bot in Telegram and press Start, then try again.');
      if (updates.length) await chrome.storage.local.set({ tgOffset: updates[updates.length - 1].update_id + 1 });
      return { chats: [...found.values()] };
    },
  };
  const h = handlers[msg && msg.type];
  if (!h) return false;
  // Changes go through the queue; manual checks too, so they never overlap a scheduled one.
  enqueue(h).then(
    (data) => sendResponse({ ok: true, data }),
    (e) => sendResponse({ ok: false, error: String((e && e.message) || e) }),
  );
  return true;
});

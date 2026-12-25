import { parseMovieUrl, formatDate, timeAgo, groupByVenue, escapeHtml, datePassed, todayInIndia } from './util.js';

const $ = (id) => document.getElementById(id);

// Telegram chats from Alert settings (older versions stored a single telegramChatId).
function getChats(settings) {
  if (!settings.telegramToken) return [];
  const list = Array.isArray(settings.telegramChats) ? settings.telegramChats.filter((c) => c && c.id) : [];
  if (!list.length && settings.telegramChatId) String(settings.telegramChatId).split(',').map((x) => x.trim()).filter(Boolean).forEach((id) => list.push({ id, name: '' }));
  return list.map((c) => ({ id: String(c.id), name: c.name || c.id }));
}
let chats = [];
let editing = null; // { id, ticked: Set } while changing a watch's recipients

const checkboxes = (list, ticked, attr) => list.map((c) =>
  `<label><input type="checkbox" ${attr}="${escapeHtml(c.id)}" ${ticked.has(c.id) ? 'checked' : ''}/>${escapeHtml(c.name)}</label>`).join('');
// All ticked -> null (everyone, including people added later); otherwise the chosen ids.
const toRecipients = (ids) => (ids.length === chats.length ? null : ids);
function recipientNames(w) {
  if (!chats.length) return '';
  if (!Array.isArray(w.recipients) || !w.recipients.length) return chats.length > 1 ? 'Everyone' : '';
  const names = chats.filter((c) => w.recipients.includes(c.id)).map((c) => c.name);
  return names.length ? names.join(', ') : 'Nobody on Telegram (they were removed from Alert settings)';
}

let pickerKey = '';
function renderAddPicker() {
  const key = chats.map((c) => c.id + c.name).join('|');
  if (key === pickerKey) return; // keep the user's ticks while the list is unchanged
  pickerKey = key;
  $('recipientsWrap').style.display = chats.length > 1 ? 'block' : 'none';
  $('recipients').innerHTML = checkboxes(chats, new Set(chats.map((c) => c.id)), 'data-chat');
}
const send = (msg) => chrome.runtime.sendMessage(msg).then((r) => {
  if (!r || !r.ok) throw new Error((r && r.error) || 'Something went wrong');
  return r.data;
});

// Prefill from the current tab when it is a supported movie page.
chrome.tabs.query({ active: true, currentWindow: true }).then(([tab]) => {
  if (!tab || !tab.url) return;
  try { parseMovieUrl(tab.url); $('url').value = tab.url; onUrl(); } catch { /* not a movie page */ }
});

function onUrl() {
  const raw = $('url').value.trim();
  $('formMsg').textContent = '';
  if (!raw) { $('detected').textContent = ''; return; }
  try {
    const info = parseMovieUrl(raw);
    const stale = datePassed(info.date);
    $('detected').textContent = `${info.site} · ${info.title}${info.city ? ` · ${info.city}` : ''}${stale ? ` · the date in this link (${formatDate(info.date)}) has passed, so pick a new one` : ''}`;
    if (stale) $('date').value = '';
    else if (info.date) $('date').value = info.date;
    $('date').required = info.dateRequired;
  } catch (e) {
    $('detected').innerHTML = `<span class="err">${escapeHtml(e.message)}</span>`;
  }
}
$('url').addEventListener('input', onUrl);
$('date').min = todayInIndia(); // past dates can't be watched

$('addForm').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const btn = $('addBtn');
  btn.disabled = true;
  $('formMsg').className = '';
  $('formMsg').textContent = '';
  try {
    const ticked = [...document.querySelectorAll('#recipients input:checked')].map((i) => i.dataset.chat);
    if (chats.length > 1 && !ticked.length) throw new Error('Tick at least one person to send alerts to.');
    await send({
      type: 'add', url: $('url').value, date: $('date').value, intervalMin: $('interval').value,
      cinemaFilter: $('filter').value, recipients: chats.length > 1 ? toRecipients(ticked) : null,
    });
    $('formMsg').className = 'okmsg';
    $('formMsg').textContent = 'Added. The first check is running — you\'ll get a "Now watching" message.';
    $('url').value = ''; $('filter').value = ''; $('detected').textContent = '';
  } catch (e) {
    $('formMsg').className = 'err';
    $('formMsg').textContent = e.message;
  } finally {
    btn.disabled = false;
  }
});

$('openSettings').addEventListener('click', () => chrome.runtime.openOptionsPage());

function statusPill(w) {
  if (datePassed(w.date)) return '<span class="pill">Date passed</span>';
  if (!w.active) return '<span class="pill">Stopped</span>';
  if (!w.lastCheck) return '<span class="pill">First check pending…</span>';
  switch (w.lastStatus) {
    case 'ok': return `<span class="pill ok">${(w.lastShows || []).length} show${(w.lastShows || []).length === 1 ? '' : 's'} listed</span>`;
    case 'not-open': return '<span class="pill warn">Date not open yet</span>';
    case 'no-shows': return '<span class="pill warn">No shows yet</span>';
    case 'verify': return '<span class="pill bad">Site wants a human check</span>';
    default: return '<span class="pill bad">Check failed</span>';
  }
}

async function render() {
  const { watches = {}, settings = {}, lastDeliveryError = '' } = await chrome.storage.local.get(['watches', 'settings', 'lastDeliveryError']);
  chats = getChats(settings);
  renderAddPicker();
  const banner = $('banner');
  const hasTelegram = settings.telegramToken && ((settings.telegramChats || []).length || settings.telegramChatId);
  const hasChannel = hasTelegram || (settings.resendKey && settings.emailTo);
  if (!hasChannel) {
    banner.style.display = 'block';
    banner.innerHTML = 'Only desktop notifications are on. <button class="link" id="b1">Set up Telegram or email</button> to get alerts on your phone.';
    $('b1').onclick = () => chrome.runtime.openOptionsPage();
  } else if (lastDeliveryError) {
    banner.style.display = 'block';
    banner.innerHTML = `<span class="err">Last alert had a problem: ${escapeHtml(lastDeliveryError)}</span>`;
  } else banner.style.display = 'none';

  const list = Object.values(watches).sort((a, b) => (b.active - a.active) || (b.createdAt - a.createdAt));
  const el = $('list');
  if (!list.length) { el.innerHTML = '<div class="hint">Nothing yet. Paste a movie page link above.</div>'; return; }
  el.innerHTML = list.map((w) => {
    const venues = [...groupByVenue(w.lastShows || [])]
      .map(([v, s]) => `<div><b>${escapeHtml(v)}</b>: ${s.map((x) => escapeHtml(x.time)).join(', ')}</div>`).join('');
    return `<div class="card watch ${w.active && !datePassed(w.date) ? '' : 'paused'}" data-id="${w.id}">
      <div class="top">
        <div>
          <div class="name">${escapeHtml(w.title)}</div>
          <div class="meta">${escapeHtml(w.site)}${w.city ? ` · ${escapeHtml(w.city)}` : ''} · ${escapeHtml(formatDate(w.date))} · every ${w.intervalMin} min</div>
          ${w.cinemaFilter ? `<div class="meta">Cinemas: ${escapeHtml(w.cinemaFilter)}</div>` : ''}
          ${recipientNames(w) ? `<div class="meta">Alerts to: ${escapeHtml(recipientNames(w))}</div>` : ''}
        </div>
        ${statusPill(w)}
      </div>
      <div class="status hint">Checked ${timeAgo(w.lastCheck)}${w.lastChange ? ` · last new show ${timeAgo(w.lastChange)}` : ''}${w.lastError ? `<br><span class="err">${escapeHtml(w.lastError)}</span>` : ''}</div>
      ${venues ? `<details class="venues"><summary>Current shows</summary>${venues}</details>` : ''}
      <div class="actions">
        ${datePassed(w.date) ? '' : w.active ? '<button data-act="stop">⏹ Stop</button>' : '<button data-act="resume">▶ Resume</button>'}
        ${datePassed(w.date) ? '' : '<button data-act="check">Check now</button>'}
        <button data-act="open">Open page</button>
        ${chats.length > 1 && !(editing && editing.id === w.id) ? '<button data-act="recips">Change who gets alerts</button>' : ''}
        <button data-act="remove">Remove</button>
      </div>
      ${editing && editing.id === w.id ? `<div class="edit-recips">
        <div class="recips">${checkboxes(chats, editing.ticked, 'data-edit')}</div>
        <div class="actions"><button data-act="saveRecips" class="primary" style="padding:4px 10px">Save</button><button data-act="cancelRecips">Cancel</button></div>
      </div>` : ''}
    </div>`;
  }).join('');
}

$('list').addEventListener('change', (ev) => {
  const box = ev.target.closest('input[data-edit]');
  if (!box || !editing) return;
  if (box.checked) editing.ticked.add(box.dataset.edit);
  else editing.ticked.delete(box.dataset.edit);
});

$('list').addEventListener('click', async (ev) => {
  const btn = ev.target.closest('button[data-act]');
  if (!btn) return;
  const id = btn.closest('.watch').dataset.id;
  const act = btn.dataset.act;
  if (act === 'open') {
    const { watches } = await chrome.storage.local.get('watches');
    chrome.tabs.create({ url: watches[id].url });
    return;
  }
  if (act === 'recips') {
    const { watches } = await chrome.storage.local.get('watches');
    const r = watches[id].recipients;
    editing = { id, ticked: new Set(Array.isArray(r) && r.length ? r : chats.map((c) => c.id)) };
    render();
    return;
  }
  if (act === 'cancelRecips') { editing = null; render(); return; }
  if (act === 'saveRecips') {
    const ids = [...editing.ticked];
    if (!ids.length) { alert('Tick at least one person.'); return; }
    editing = null;
    await send({ type: 'update', id, patch: { recipients: toRecipients(ids) } }).catch((e) => alert(e.message));
    render();
    return;
  }
  if (act === 'remove' && !confirm('Remove this watch?')) return;
  btn.disabled = true;
  if (act === 'check') btn.textContent = 'Checking…';
  try { await send({ type: act, id }); } catch (e) { alert(e.message); }
  render();
});

chrome.storage.onChanged.addListener(render);
render();
setInterval(render, 30000);

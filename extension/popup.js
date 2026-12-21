import { parseMovieUrl, formatDate, timeAgo, groupByVenue, escapeHtml } from './util.js';

const $ = (id) => document.getElementById(id);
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
    $('detected').textContent = `${info.site} · ${info.title}${info.city ? ` · ${info.city}` : ''}`;
    if (info.date) $('date').value = info.date;
    $('date').required = info.dateRequired;
  } catch (e) {
    $('detected').innerHTML = `<span class="err">${escapeHtml(e.message)}</span>`;
  }
}
$('url').addEventListener('input', onUrl);

$('addForm').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const btn = $('addBtn');
  btn.disabled = true;
  $('formMsg').className = '';
  $('formMsg').textContent = '';
  try {
    await send({ type: 'add', url: $('url').value, date: $('date').value, intervalMin: $('interval').value, cinemaFilter: $('filter').value });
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
  if (!w.active) return '<span class="pill">Stopped</span>';
  if (!w.lastCheck) return '<span class="pill">First check pending…</span>';
  switch (w.lastStatus) {
    case 'ok': return `<span class="pill ok">${(w.lastShows || []).length} shows listed</span>`;
    case 'not-open': return '<span class="pill warn">Date not open yet</span>';
    case 'no-shows': return '<span class="pill warn">No shows yet</span>';
    case 'verify': return '<span class="pill bad">Site wants a human check</span>';
    default: return '<span class="pill bad">Check failed</span>';
  }
}

async function render() {
  const { watches = {}, settings = {}, lastDeliveryError = '' } = await chrome.storage.local.get(['watches', 'settings', 'lastDeliveryError']);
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
    return `<div class="card watch ${w.active ? '' : 'paused'}" data-id="${w.id}">
      <div class="top">
        <div>
          <div class="name">${escapeHtml(w.title)}</div>
          <div class="meta">${escapeHtml(w.site)}${w.city ? ` · ${escapeHtml(w.city)}` : ''} · ${escapeHtml(formatDate(w.date))} · every ${w.intervalMin} min</div>
          ${w.cinemaFilter ? `<div class="meta">Cinemas: ${escapeHtml(w.cinemaFilter)}</div>` : ''}
        </div>
        ${statusPill(w)}
      </div>
      <div class="status hint">Checked ${timeAgo(w.lastCheck)}${w.lastChange ? ` · last new show ${timeAgo(w.lastChange)}` : ''}${w.lastError ? `<br><span class="err">${escapeHtml(w.lastError)}</span>` : ''}</div>
      ${venues ? `<details class="venues"><summary>Current shows</summary>${venues}</details>` : ''}
      <div class="actions">
        ${w.active ? '<button data-act="stop">⏹ Stop</button>' : '<button data-act="resume">▶ Resume</button>'}
        <button data-act="check">Check now</button>
        <button data-act="open">Open page</button>
        <button data-act="remove">Remove</button>
      </div>
    </div>`;
  }).join('');
}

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
  if (act === 'remove' && !confirm('Remove this watch?')) return;
  btn.disabled = true;
  if (act === 'check') btn.textContent = 'Checking…';
  try { await send({ type: act, id }); } catch (e) { alert(e.message); }
  render();
});

chrome.storage.onChanged.addListener(render);
render();
setInterval(render, 30000);

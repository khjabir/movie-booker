const $ = (id) => document.getElementById(id);
const FIELDS = ['telegramToken', 'resendKey', 'emailTo', 'emailFrom', 'openMode'];
const DEFAULTS = { emailFrom: 'Booker <onboarding@resend.dev>', openMode: 'minimized', desktop: true };

let chats = []; // [{ id, name }]
let found = []; // detected but not yet added

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const kind = (c) => (c.type === 'group' || c.type === 'supergroup' || String(c.id).startsWith('-') ? 'group' : 'person');

function renderChats() {
  $('chatList').innerHTML = chats.length
    ? chats.map((c, i) => `<div class="chat"><span><span class="who">${kind(c) === 'group' ? '👥' : '👤'} ${esc(c.name || 'Unnamed chat')}</span><span class="id">${esc(c.id)}</span></span><button data-remove="${i}" type="button">Remove</button></div>`).join('')
    : '<div class="hint">No one yet. Click <b>Find chats</b> after people have pressed Start in your bot.</div>';
  const fresh = found.filter((f) => !chats.some((c) => c.id === f.id));
  $('found').innerHTML = fresh.length
    ? `<div class="hint" style="margin-top:10px">Found — click to add:</div>` + fresh.map((c) => `<div class="chat"><span><span class="who">${kind(c) === 'group' ? '👥' : '👤'} ${esc(c.name || 'Unnamed chat')}</span><span class="id">${esc(c.id)}</span></span><button data-add="${esc(c.id)}" type="button">Add</button></div>`).join('')
    : '';
}

$('chatList').addEventListener('click', (e) => {
  const b = e.target.closest('[data-remove]');
  if (!b) return;
  chats.splice(Number(b.dataset.remove), 1);
  renderChats();
  flash('Click Save to keep this change.');
});
$('found').addEventListener('click', (e) => {
  const b = e.target.closest('[data-add]');
  if (!b) return;
  const c = found.find((f) => f.id === b.dataset.add);
  if (c && !chats.some((x) => x.id === c.id)) chats.push({ id: c.id, name: c.name, type: c.type });
  renderChats();
  flash('Click Save to keep this change.');
});
$('manualAdd').addEventListener('click', () => {
  const id = $('manualId').value.trim();
  if (!/^-?\d+$/.test(id)) { flash('A chat ID is a number, like 123456789 or -1001234567890.', true); return; }
  if (!chats.some((c) => c.id === id)) chats.push({ id, name: $('manualName').value.trim() });
  $('manualId').value = ''; $('manualName').value = '';
  renderChats();
  flash('Click Save to keep this change.');
});

async function load() {
  const { settings = {} } = await chrome.storage.local.get('settings');
  const s = { ...DEFAULTS, ...settings };
  FIELDS.forEach((f) => ($(f).value = s[f] || ''));
  $('desktop').checked = s.desktop !== false;
  chats = Array.isArray(s.telegramChats) ? s.telegramChats.map((c) => ({ ...c, id: String(c.id) })) : [];
  if (!chats.length && s.telegramChatId) {
    // Carry over the single chat from an earlier version.
    String(s.telegramChatId).split(',').map((x) => x.trim()).filter(Boolean).forEach((id) => chats.push({ id, name: '' }));
  }
  renderChats();
}

function collect() {
  const s = {};
  FIELDS.forEach((f) => (s[f] = $(f).value.trim()));
  s.desktop = $('desktop').checked;
  s.telegramChats = chats;
  s.telegramChatId = ''; // replaced by telegramChats
  return s;
}

async function save() {
  const { settings = {} } = await chrome.storage.local.get('settings');
  await chrome.storage.local.set({ settings: { ...settings, ...collect() }, lastDeliveryError: '' });
  flash('Saved.');
}

function flash(text, isErr) {
  $('saveMsg').className = isErr ? 'err' : 'okmsg';
  $('saveMsg').textContent = text;
}

$('save').addEventListener('click', save);

$('detect').addEventListener('click', async () => {
  $('detectMsg').className = 'hint';
  $('detectMsg').textContent = 'Looking…';
  const r = await chrome.runtime.sendMessage({ type: 'detectChat', token: $('telegramToken').value.trim() });
  if (r && r.ok) {
    found = r.data.chats;
    const fresh = found.filter((f) => !chats.some((c) => c.id === f.id)).length;
    $('detectMsg').className = 'okmsg';
    $('detectMsg').textContent = fresh ? `Found ${fresh} new chat${fresh > 1 ? 's' : ''}.` : 'No new chats — everyone found is already added.';
  } else {
    $('detectMsg').className = 'err';
    $('detectMsg').textContent = (r && r.error) || 'Could not reach Telegram. Check the bot token.';
  }
  renderChats();
});

$('test').addEventListener('click', async () => {
  await save();
  flash('Sending…');
  const r = await chrome.runtime.sendMessage({ type: 'test' });
  const errors = (r && r.ok && r.data.errors) || [r && r.error].filter(Boolean);
  if (errors.length) flash(errors.join(' | '), true);
  else flash(`Sent to ${chats.length} Telegram chat${chats.length === 1 ? '' : 's'}${$('emailTo').value ? ', email' : ''} and this computer.`);
});

load();

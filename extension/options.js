const $ = (id) => document.getElementById(id);
const FIELDS = ['telegramToken', 'telegramChatId', 'resendKey', 'emailTo', 'emailFrom', 'openMode'];
const DEFAULTS = { emailFrom: 'Booker <onboarding@resend.dev>', openMode: 'minimized', desktop: true };

async function load() {
  const { settings = {} } = await chrome.storage.local.get('settings');
  const s = { ...DEFAULTS, ...settings };
  FIELDS.forEach((f) => ($(f).value = s[f] || ''));
  $('desktop').checked = s.desktop !== false;
}

function collect() {
  const s = {};
  FIELDS.forEach((f) => (s[f] = $(f).value.trim()));
  s.desktop = $('desktop').checked;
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
  $('detectMsg').textContent = 'Looking for your message…';
  const r = await chrome.runtime.sendMessage({ type: 'detectChat', token: $('telegramToken').value.trim() });
  if (r && r.ok) {
    $('telegramChatId').value = r.data.chatId;
    $('detectMsg').className = 'okmsg';
    $('detectMsg').textContent = `Found ${r.data.name || 'your chat'} (${r.data.chatId}). Click Save.`;
  } else {
    $('detectMsg').className = 'err';
    $('detectMsg').textContent = (r && r.error) || 'Could not reach Telegram.';
  }
});

$('test').addEventListener('click', async () => {
  await save();
  flash('Sending…');
  const r = await chrome.runtime.sendMessage({ type: 'test' });
  const errors = (r && r.ok && r.data.errors) || [r && r.error].filter(Boolean);
  if (errors.length) flash(errors.join(' | '), true);
  else flash('Sent. Check Telegram, your inbox and this computer\'s notifications.');
});

load();

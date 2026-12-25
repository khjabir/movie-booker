// Shared helpers for the popup, settings page and background worker.

export const SUPPORTED = [
  { site: 'BookMyShow', hosts: ['in.bookmyshow.com'] },
  { site: 'District', hosts: ['www.district.in', 'district.in'] },
  { site: 'PVR INOX', hosts: ['www.pvrcinemas.com', 'pvrcinemas.com'] },
];

export function slugToTitle(slug) {
  return decodeURIComponent(slug || '')
    .replace(/[-_]+/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();
}

const iso = (ymd) => `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`;

// Reads a movie page URL and works out the site, movie, city and date.
// Throws an Error with a readable message for unsupported links.
export function parseMovieUrl(raw) {
  let u;
  try {
    u = new URL(String(raw).trim());
  } catch {
    throw new Error('That does not look like a link. Paste the full movie page address.');
  }
  const host = u.hostname.toLowerCase();
  const found = SUPPORTED.find((s) => s.hosts.includes(host));
  if (!found) throw new Error('Only BookMyShow (in.bookmyshow.com), District (district.in) and PVR INOX (pvrcinemas.com) links are supported.');

  if (found.site === 'BookMyShow') {
    const m = u.pathname.match(/\/movies\/([^/]+)\/([^/]+)\/buytickets\/(ET\d+)(?:\/(\d{8}))?/i);
    if (!m) throw new Error('Open the movie on BookMyShow, choose your city, tap "Book tickets", then copy the address from the showtimes page (it contains /buytickets/).');
    return { site: found.site, url: u.toString(), city: slugToTitle(m[1]), title: slugToTitle(m[2]), eventCode: m[3], date: m[4] ? iso(m[4]) : '', dateRequired: false };
  }
  if (found.site === 'District') {
    const m = u.pathname.match(/\/movies\/(.+?)-movie-tickets(?:-in-([a-z0-9-]+?))?-(MV\d+)/i);
    if (!m) throw new Error('Copy the District movie page address (it looks like /movies/<name>-movie-tickets-in-<city>-MV123).');
    return { site: found.site, url: u.toString(), city: m[2] ? slugToTitle(m[2]) : '', title: slugToTitle(m[1]), date: u.searchParams.get('fromdate') || '', dateRequired: false };
  }
  const m = u.pathname.match(/\/moviesessions\/([^/]+)\/([^/]+)\/(\d+)/i);
  if (!m) throw new Error('Copy the PVR INOX showtimes address (it looks like /moviesessions/<City>/<MOVIE>/<id>).');
  return { site: found.site, url: u.toString(), city: slugToTitle(m[1]), title: slugToTitle(m[2]), date: '', dateRequired: true };
}

// Returns the movie URL pointed at the given date (YYYY-MM-DD).
// PVR has no date in its URL; the checker picks the date on the page instead.
export function urlForDate(info, date) {
  if (!date) return info.url;
  const u = new URL(info.url);
  if (info.site === 'BookMyShow') {
    const ymd = date.replace(/-/g, '');
    u.pathname = /\/buytickets\/ET\d+\/\d{8}/i.test(u.pathname)
      ? u.pathname.replace(/(\/buytickets\/ET\d+\/)\d{8}/i, `$1${ymd}`)
      : u.pathname.replace(/(\/buytickets\/ET\d+)\/?/i, `$1/${ymd}`);
  } else if (info.site === 'District') {
    u.searchParams.set('fromdate', date);
  }
  return u.toString();
}

export function showKey(s) {
  return [s.date, s.venue, s.time, s.screen].map((x) => String(x || '').toLowerCase().trim()).join('|');
}

export function matchesFilter(show, filter) {
  const words = String(filter || '')
    .split(',')
    .map((w) => w.trim().toLowerCase())
    .filter(Boolean);
  if (!words.length) return true;
  const venue = String(show.venue || '').toLowerCase();
  return words.some((w) => venue.includes(w));
}

export function groupByVenue(shows) {
  const map = new Map();
  for (const s of shows) {
    const k = s.venue || 'Unknown cinema';
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(s);
  }
  for (const list of map.values()) list.sort((a, b) => toMinutes(a.time) - toMinutes(b.time));
  return map;
}

export function toMinutes(t) {
  const m = String(t || '').match(/(\d{1,2}):(\d{2})\s*(AM|PM)?/i);
  if (!m) return 0;
  let h = Number(m[1]) % 12;
  if (m[3] && m[3].toUpperCase() === 'PM') h += 12;
  if (!m[3]) h = Number(m[1]);
  return h * 60 + Number(m[2]);
}

export function formatDate(isoDate) {
  if (!isoDate) return 'the first date shown';
  const d = new Date(`${isoDate}T00:00:00`);
  if (Number.isNaN(d.getTime())) return isoDate;
  return d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
}

export function escapeHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
}

// Today's date in India as YYYY-MM-DD. All three sites list Indian showtimes, so the day
// changes at midnight IST whatever this computer's clock is set to.
export function todayInIndia(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const p = Object.fromEntries(parts.map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}

// True once the whole day is over in India. A watch with no date never passes.
export function datePassed(isoDate, now = new Date()) {
  return /^\d{4}-\d{2}-\d{2}$/.test(isoDate || '') && isoDate < todayInIndia(now);
}

export function timeAgo(ts) {
  if (!ts) return 'never';
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

export function newId() {
  return Math.random().toString(36).slice(2, 8);
}

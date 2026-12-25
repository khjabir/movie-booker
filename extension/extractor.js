// Runs inside the movie page (injected with chrome.scripting.executeScript, world: MAIN).
// It must stay fully self-contained: no imports, no references to outside variables.
// Returns { ready, site, date, dateOpen, shows: [{ venue, time, screen, date, id }] }
// or { ready: false, challenge, error } when the page never produced showtimes.
export async function extractShows(opts = {}) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const clean = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  const deadline = Date.now() + (opts.timeoutMs || 30000);
  const host = location.hostname;

  const isChallenge = () =>
    /just a moment|attention required|verify you are human|access denied|are you a robot/i.test(document.title) ||
    !!document.querySelector('#challenge-form, #challenge-stage, .cf-turnstile, iframe[src*="challenges.cloudflare.com"]');
  // A flat refusal (not a check that can be completed): waiting will not change it.
  const isBlocked = () =>
    /^access denied$/i.test(document.title.trim()) ||
    (/attention required/i.test(document.title) && /you have been blocked/i.test(document.body ? document.body.innerText : ''));

  // Iterative walk over a JSON-ish object graph.
  function walk(root, visit) {
    const stack = [root];
    const seen = new Set();
    while (stack.length) {
      const o = stack.pop();
      if (!o || typeof o !== 'object' || seen.has(o)) continue;
      seen.add(o);
      visit(o);
      for (const k in o) {
        const v = o[k];
        if (v && typeof v === 'object') stack.push(v);
      }
    }
  }

  const ymdToIso = (d) => (d && /^\d{8}$/.test(d) ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}` : d || null);

  // ---------- BookMyShow: server-rendered window.__INITIAL_STATE__ ----------
  function bookmyshow() {
    const st = window.__INITIAL_STATE__;
    if (!st || document.readyState === 'loading') return null;
    const api = st.showtimesFunctionalApi || {};
    const queries = api.queries || {};
    const primary = Object.keys(queries).filter((k) => k.startsWith('fetchPrimaryDynamic') && queries[k] && queries[k].data);
    const roots = primary.length ? primary.map((k) => queries[k].data) : [api];
    const fromUrl = (location.pathname.match(/\/(\d{8})(?:\/|$)/) || [])[1];
    const requested = opts.date ? opts.date.replace(/-/g, '') : fromUrl || null;

    // When a date isn't open yet, BookMyShow serves (and then redirects to) the nearest open date.
    // The response's own showDate / dateCode says which date the data really is for.
    const dateVotes = {};
    const shows = [];
    for (const root of roots) {
      walk(root, (o) => {
        for (const key of ['showDate', 'dateCode']) {
          if (typeof o[key] === 'string' && /^\d{8}$/.test(o[key])) dateVotes[o[key]] = (dateVotes[o[key]] || 0) + 1;
        }
        if (o.type !== 'venue-card' || !o.additionalData || !o.additionalData.venueName) return;
        const venue = clean(o.additionalData.venueName);
        for (const sec of o.showtimesSections || []) {
          for (const s of sec.showtimes || []) {
            shows.push({
              venue,
              time: clean(s.title),
              screen: clean(s.screenAttr),
              id: clean(s.cta && s.cta.analytics && s.cta.analytics.show_session_id),
            });
          }
        }
      });
    }
    const voted = Object.keys(dateVotes).sort((a, b) => dateVotes[b] - dateVotes[a])[0];
    const actual = voted || fromUrl || requested;
    const dateOpen = !requested || requested === actual;
    shows.forEach((s) => (s.date = ymdToIso(actual)));
    return { ready: true, site: 'BookMyShow', date: ymdToIso(requested || actual), actualDate: ymdToIso(actual), dateOpen, shows: dateOpen ? shows : [] };
  }

  // ---------- District (Zomato): Next.js __NEXT_DATA__ ----------
  function district() {
    const el = document.getElementById('__NEXT_DATA__');
    if (!el) return document.readyState === 'complete' && Date.now() > deadline - 20000 ? generic('District') : null;
    const data = JSON.parse(el.textContent);
    // Without a chosen city, District serves a general movie page that never lists showtimes.
    // Say so instead of reporting "no shows" forever.
    const pageData = (data.props && data.props.pageProps && data.props.pageProps.data) || {};
    const serverState = pageData.serverState || {};
    if (pageData.isGeneric === true || (!pageData.cityName && !('movieSessions' in serverState))) {
      return {
        failed: true,
        settling: true, // on a first visit District picks the city from the link and reloads itself
        error: "District isn't showing showtimes because no city is chosen in this Chrome.",
        fix: 'Open district.in in Chrome, choose your city, then press Check now in Booker.',
      };
    }
    const want = opts.date || new URL(location.href).searchParams.get('fromdate') || null;
    const shows = [];
    walk(data, (o) => {
      if (!o.cinemaInfo || !Array.isArray(o.sessions)) return;
      const venue = clean(o.cinemaInfo.name || o.cinemaInfo.label);
      for (const s of [...o.sessions, ...(Array.isArray(o.extraSessions) ? o.extraSessions : [])]) {
        if (want && s.showDate && s.showDate !== want) continue;
        shows.push({
          venue,
          time: clean(s.showTimeText),
          screen: clean(s.audi || s.scrnFmt),
          date: s.showDate || want,
          id: clean(s.sid),
        });
      }
    });
    return { ready: true, site: 'District', date: want, dateOpen: shows.length > 0, shows };
  }

  // ---------- PVR INOX: client-rendered, read from the DOM ----------
  async function pvr() {
    const strip = () => [...document.querySelectorAll('.calnder-current li')];
    const tabs = () => [...document.querySelectorAll('.p-accordion-tab')];
    const pageSettled = /unable to spot the right showtime|no shows? available|no sessions/i.test(document.body.innerText);
    if (!strip().length && !tabs().length && !pageSettled) return null; // still loading

    if (opts.date) {
      const day = String(Number(opts.date.slice(8, 10)));
      const li = strip().find((l) => [...l.querySelectorAll('h5')].some((h) => clean(h.textContent) === day));
      if (!li) return { ready: true, site: 'PVR INOX', date: opts.date, dateOpen: false, shows: [] };
      const box = li.firstElementChild || li;
      const isActive = /active/.test(box.className) && !/inactive/.test(box.className);
      if (!isActive) {
        box.click();
        await sleep(4000);
      }
    }
    const shows = [];
    for (const t of tabs()) {
      const venue = clean((t.querySelector('.cinemas-name h2') || t.querySelector('h2') || {}).textContent);
      for (const h of t.querySelectorAll('.show-times h5')) {
        const time = clean(h.textContent);
        if (/\d{1,2}:\d{2}/.test(time)) shows.push({ venue, time, screen: '', date: opts.date || '', id: '' });
      }
    }
    return { ready: true, site: 'PVR INOX', date: opts.date || '', dateOpen: shows.length > 0, shows };
  }

  // ---------- Fallback: pair time-looking lines with the line above them ----------
  function generic(site) {
    if (document.readyState !== 'complete') return null;
    const lines = document.body.innerText.split('\n').map(clean).filter(Boolean);
    const shows = [];
    let venue = '';
    for (const line of lines) {
      if (/^\d{1,2}:\d{2}\s?(AM|PM)$/i.test(line)) shows.push({ venue, time: line, screen: '', date: opts.date || '', id: '' });
      else if (line.length > 6 && line.length < 90) venue = line;
    }
    return { ready: true, site: site || location.hostname, date: opts.date || '', dateOpen: shows.length > 0, shows, generic: true };
  }

  let lastError = '';
  while (Date.now() < deadline) {
    if (isBlocked()) {
      return {
        ready: false,
        challenge: false,
        blocked: true,
        error: 'The site refused to show this page.',
        fix: 'Open the page in Chrome to see what it says. A VPN, proxy or office network is the usual cause.',
        pageTitle: document.title,
        url: location.href,
      };
    }
    if (isChallenge()) {
      // A real browser often clears this on its own within a few seconds; never try to solve it.
      await sleep(1500);
      continue;
    }
    try {
      let r = null;
      if (host.endsWith('bookmyshow.com')) r = bookmyshow();
      else if (host.endsWith('district.in')) r = district();
      else if (host.endsWith('pvrcinemas.com')) r = await pvr();
      else r = generic();
      if (r && r.failed) return { ready: false, challenge: false, settling: !!r.settling, error: r.error, fix: r.fix, pageTitle: document.title, url: location.href };
      if (r && r.ready) {
        const seen = new Set();
        r.shows = r.shows.filter((x) => {
          const k = [x.date, x.venue, x.time, x.screen].join('|').toLowerCase();
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        });
        r.pageTitle = document.title;
        return r;
      }
    } catch (e) {
      lastError = String((e && e.message) || e);
    }
    await sleep(1000);
  }
  return { ready: false, challenge: isChallenge(), error: lastError || 'Timed out waiting for showtimes', pageTitle: document.title, url: location.href };
}

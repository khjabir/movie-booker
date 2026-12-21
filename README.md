# Booker – Showtime Notifier

A Chrome extension that watches a movie's showtimes page on **BookMyShow**, **District** or **PVR INOX**, checks it on a schedule, and alerts you on **Telegram**, **email** and your desktop when new shows are added. Stop watching from the extension, from a button in the Telegram alert, or by messaging the bot.

Everything is free: no server, no hosting and no paid API.

## Why a Chrome extension and not Vercel

- **The ticket sites block servers.** BookMyShow sits behind Cloudflare bot protection. A plain request from a script, and certainly from a cloud server such as Vercel, gets an "Attention Required" block page. Booker opens the page in *your own* Chrome, exactly as if you had refreshed it, so it sees what you see.
- **Vercel Hobby can't run frequent jobs.** Hobby cron jobs run at most once a day.

The trade-off is that checks only run **while Chrome is open and your computer is awake**.

## Install (2 minutes)

1. Open `chrome://extensions` in Chrome.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose the `extension` folder inside this project.
4. Pin Booker from the puzzle-piece menu so its icon stays in the toolbar.

## Set up alerts

Click the Booker icon, then **Alert settings**.

**Telegram (recommended):**
1. In Telegram, message **@BotFather**, send `/newbot` and follow the prompts. Copy the token.
2. Paste the token into Booker, then open your new bot in Telegram and press **Start**.
3. Click **Detect my chat**, then **Save**, then **Send a test alert**.

**Email (optional):** create a free [Resend](https://resend.com) account and an API key. Without your own domain, Resend only delivers to the address you signed up with, so use that one.

## Watch a movie

1. Open the movie's showtimes page, with your city chosen, for example:
   `https://in.bookmyshow.com/movies/coimbatore/athimanoharam/buytickets/ET00524933/20261224?...`
   - BookMyShow: the page after "Book tickets" (it contains `/buytickets/`). The date is read from the link.
   - District: `district.in/movies/<movie>-movie-tickets-in-<city>-MV…`. District uses the location set in your District account.
   - PVR INOX: `pvrcinemas.com/moviesessions/<City>/<MOVIE>/<id>`. **Pick the date** in Booker, because PVR links don't include one.
2. Click the Booker icon. The link is filled in automatically when you're on a supported page.
3. Choose the date and how often to check. Optionally list the cinemas you care about (comma-separated, e.g. `Brookefields, Broadway`).
4. Click **Start watching**. You'll get a quiet "Now watching" message showing what's listed now. After that you only hear from Booker when something new appears.

If the date you picked isn't open for booking yet, Booker treats it as "no shows" and alerts you when it opens. BookMyShow silently redirects unopened dates to the nearest open one; Booker detects that and doesn't mistake those shows for yours.

## Stop when you've got your ticket

- **Telegram:** tap **⏹ Stop watching** under any alert, or send `/list` and then `/stop 1`.
- **Extension:** click **⏹ Stop** (or **Remove**) on the watch.
- **Desktop notification:** click **Stop watching**.

Telegram commands (polled once a minute): `/list`, `/stop N`, `/resume N`, `/check N`, `/remove N`, and `/add <link> [YYYY-MM-DD]`.

## Good to know

- **Keep the computer awake.** On a Mac, either keep it plugged in with *System Settings → Battery → Options → Prevent automatic sleeping when the display is off* turned on, or run `caffeinate -i` in Terminal while you're waiting for a release.
- **How a check looks.** Each check opens the page for a few seconds in a minimized window and then closes it. You can switch to a background tab in Alert settings.
- **Human-verification checks.** If a site asks "verify you are human", Booker never tries to answer it. After three failed checks it sends you one warning. Open the page in Chrome, complete the check yourself, and Booker carries on.
- **Be polite.** Every 5 minutes is plenty. The minimum is 2 minutes.
- **If a site changes its layout,** Booker warns you after three failed checks rather than going quiet. The page readers are in `extension/extractor.js`.

## Files

```
extension/
  manifest.json   Chrome extension manifest (MV3)
  background.js   Scheduling, page checks, comparing results, Telegram/email/desktop alerts, Telegram commands
  extractor.js    Reads showtimes from each site's page (BookMyShow state, District page data, PVR page)
  util.js         Link parsing, date handling, formatting
  popup.*         Add, stop and monitor watches
  options.*       Alert settings
  icons/
```

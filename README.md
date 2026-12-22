# 🎟 Booker – Showtime Notifier

Booker is a Chrome extension that watches a movie's showtimes page on **BookMyShow**, **District** or **PVR INOX** and tells you the moment new shows are added, on **Telegram**, by **email** and with a desktop notification.

Add a movie page, pick the date you want, and Booker checks it on a schedule. When you've got your tickets, stop it with one tap.

All of it runs on free services, with no server to host.

---

## Features

- **Three ticketing sites:** BookMyShow, District (by Zomato) and PVR INOX.
- **Date-aware:** watch a specific date, even before bookings for it open. You're alerted as soon as shows appear for that date.
- **Only new shows:** the first check records what's already listed. After that you hear about additions only, grouped by cinema with times and screens.
- **Cinema filter:** optionally watch only the cinemas you care about, such as `Brookefields, Broadway`.
- **Alerts where you want them:** Telegram (with buttons), email and desktop notifications.
- **Several people:** send alerts to as many Telegram accounts or groups as you like, and choose who hears about each movie.
- **Stop from anywhere:** tap **Stop watching** in a Telegram alert, send the bot a command, or use the extension.
- **Control from your phone:** list, stop, resume, re-check or add watches by messaging your Telegram bot.
- **Adjustable interval:** check every 2, 5, 10, 15 or 30 minutes, or every hour.
- **Tells you when something's wrong:** if a page can't be read three times in a row, you get one warning instead of silence.

---

## How it works

Each check opens the movie page in your own Chrome for a few seconds, in a minimized window by default. Booker reads the showtimes, closes the page, and compares the result with the last check. If anything new shows up, it sends you an alert.

You **don't** need to keep the movie page open. Once a watch is added, Booker opens and closes the page on its own every time it checks.

---

## Installation

1. Download or clone this project.
2. Open **`chrome://extensions`** in Chrome.
3. Turn on **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the **`extension`** folder.
5. Pin Booker from the 🧩 puzzle-piece menu so its icon stays in the toolbar.

Requires Chrome 120 or newer.

---

## Setting up alerts

Click the Booker icon, then **Alert settings**.

### Telegram (recommended)

1. In Telegram, open **[@BotFather](https://t.me/BotFather)**, send `/newbot` and follow the prompts.
2. Copy the **bot token** it gives you and paste it into Booker.
3. Open your new bot in Telegram and press **Start**.
4. Back in Booker, click **Find chats**, click **Add** next to your name, then **Save**.
5. Click **Send a test alert** to confirm it arrives.

#### Alerts for more than one person

1. Share your bot's link, `t.me/<your bot's username>`, with everyone who should get alerts.
2. Each person opens the bot and presses **Start**. Telegram doesn't let a bot message anyone who hasn't done this.
3. In Alert settings, click **Find chats**, click **Add** next to each person, then **Save**.

Each person gets alerts in their own private chat. By default every movie alerts everyone on the list; see [Choosing who gets alerts for each movie](#choosing-who-gets-alerts-for-each-movie) to split them up. Messages from anyone not on the list are ignored.

You can also add a **Telegram group**: add the bot to the group, send `/list` in the group, then use **Find chats** in the same way. A chat ID can also be added by hand under *Add a chat ID by hand*.

### Email (optional)

Booker sends email through [Resend](https://resend.com), whose free plan allows 3,000 emails a month.

1. Create a free Resend account and generate an **API key**.
2. Paste the key into Booker and enter the address to send alerts to.

> Until you verify your own domain with Resend, emails can only be sent to the address you signed up with.

### Desktop notifications

These are on by default. You can turn them off in Alert settings.

---

## Usage

### Watching a movie

1. Open the movie's **showtimes page** with your city selected:

   | Site | What the link looks like |
   |---|---|
   | BookMyShow | `in.bookmyshow.com/movies/<city>/<movie>/buytickets/ET…/20261224` |
   | District | `district.in/movies/<movie>-movie-tickets-in-<city>-MV…` |
   | PVR INOX | `pvrcinemas.com/moviesessions/<City>/<MOVIE>/<id>` |

   On BookMyShow this is the page you reach after tapping **Book tickets**.

2. Click the Booker icon. The link fills in automatically when you're on a supported page.
3. Choose the **date**. It's read from BookMyShow and District links, but you must choose it for PVR INOX.
4. Choose how often to **check**. Every 5 minutes is a good default.
5. Optionally enter **cinemas** to watch, separated by commas.
6. If you've added more than one Telegram chat, tick who should get alerts for this movie under **Send alerts to**.
7. Click **Start watching**.

You'll get a quiet **"Now watching"** message showing what's currently listed. From then on, Booker only messages you when new shows are added.

### Example alert

```
🎟 2 new shows for Athimanoharam
BookMyShow · Coimbatore · Thu, 24 Dec

PVR: Brookefields Mall, Coimbatore
06:15 PM (Screen 2) · 10:30 PM (Screen 2)

6 shows across 3 cinemas now listed.

[ 🎫 Open booking page ]  [ ⏹ Stop watching ]
```

### Choosing who gets alerts for each movie

With more than one person in Alert settings, each movie can alert different people. For example, *Athimanoharam* can alert only you while *King* alerts your friends.

- **When adding a movie:** tick the people under **Send alerts to**.
- **Later:** click **Change who gets alerts** on the movie in the Booker popup.
- **From Telegram:** a movie added with `/add` alerts only the person who added it.

Leaving everyone ticked means *everyone*, including people you add to Alert settings later.

In Telegram, each person only sees and controls their own movies. `/list` shows just the movies that alert them, and they can't stop a movie that isn't theirs. When someone stops a movie, everyone who gets its alerts is told who stopped it.

Email and desktop notifications aren't split by person: they cover every movie.

### Stopping a watch

When you've booked your tickets, stop the watch in any of these ways:

- Tap **⏹ Stop watching** under any Telegram alert.
- Click **⏹ Stop** on the watch in the Booker popup, or **Remove** to delete it.
- Click **Stop watching** on a desktop notification.
- Send the bot `/stop 1`. Use `/list` to see the numbers.

A stopped watch can be resumed at any time.

### Telegram commands

| Command | What it does |
|---|---|
| `/list` | Show your watches with their numbers and status |
| `/stop N` | Stop watch number N |
| `/resume N` | Resume watch number N |
| `/check N` | Check watch number N right now |
| `/remove N` | Delete watch number N |
| `/add <link> [YYYY-MM-DD]` | Start watching a new movie page, with alerts to you only |

Booker reads commands once a minute and only responds to chats on its list in Alert settings. Numbers in `/stop N` and the other commands refer to that person's own `/list`.

---

## Good to know

- **Chrome must be running.** Closing all Chrome windows is fine, but quitting Chrome pauses checks until you open it again.
- **Keep your computer awake.** Checks pause while it sleeps. On a Mac, either keep it plugged in with *System Settings → Battery → Options → Prevent automatic sleeping when the display is off* turned on, or run `caffeinate -i` in Terminal while you wait.
- **Where checks open.** A minimized Chrome window flashes briefly in the Dock during each check. To use a background tab in your open window instead, change *How checks open the page* in Alert settings.
- **Dates that aren't open yet.** These are shown as "Date not open yet", and Booker alerts you the moment bookings for that date go live.
- **District needs your city.** District lists cinemas for the city you've chosen on district.in in this Chrome. If you've never chosen one, District shows no showtimes at all, and Booker tells you so. Open district.in once, pick your city, and press **Check now**.
- **Human-verification checks.** If a site asks you to verify you're human, Booker won't attempt it and will let you know. Open the page in Chrome, complete the check yourself, and Booker continues.
- **Check interval.** The minimum is 2 minutes. Every 5 minutes is plenty and keeps traffic to the sites reasonable.

---

## Troubleshooting

| Problem | What to do |
|---|---|
| No "Now watching" message | Use **Send a test alert** in Alert settings to check your Telegram or email setup. Problems with the last alert are shown at the top of the popup. |
| **Find chats** finds nothing | Open your bot in Telegram, press **Start** or send any message, then try again. |
| "hasn't pressed Start in your bot" | That person needs to open your bot in Telegram and press **Start**. The others still get their alerts. |
| A watch shows "Check failed" | Click **Check now**. If it keeps failing, open the page to make sure it still loads, or remove the watch and add it again. |
| "District isn't showing showtimes because no city is chosen" | Open district.in in Chrome, choose your city, then press **Check now** on the watch. |
| A watch shows "Site wants a human check" | Open the movie page in Chrome and complete the check. |
| Emails don't arrive | Make sure the "Send alerts to" address is the one you used to sign up for Resend, and check your spam folder. |
| Nothing happens overnight | Your computer probably went to sleep. See *Keep your computer awake* above. |

---

## Privacy

- Your watches and settings are stored only in your Chrome profile, using `chrome.storage.local`.
- Only the Telegram chats you add can receive alerts or control Booker.
- Booker contacts only the three ticketing sites, Telegram's Bot API and Resend, and only to do what's described above.
- Your bot token and Resend API key never leave your browser except in requests to Telegram and Resend themselves.

---

## Project structure

```
Booker/
├── README.md
└── extension/
    ├── manifest.json   Extension manifest (Manifest V3)
    ├── background.js   Scheduling, running checks, comparing results, alerts, Telegram commands
    ├── extractor.js    Reads showtimes from each site's page
    ├── util.js         Link parsing, dates, formatting helpers
    ├── popup.html/js   Add, monitor and stop watches
    ├── options.html/js Alert settings
    ├── styles.css      Shared styles (light and dark mode)
    └── icons/          Extension icons
```

### Making changes

- **Site layouts:** if a site changes its page, update the matching function in `extension/extractor.js`: `bookmyshow()`, `district()` or `pvr()`. Each returns a list of `{ venue, time, screen, date }`.
- **Alert wording:** messages are built in `newShowsMessage()`, `startMessage()` and `problemMessage()` in `background.js`.
- **Reloading:** after editing, click the ↻ reload icon on Booker's card in `chrome://extensions`. Your watches and settings are kept.

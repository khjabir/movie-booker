#!/usr/bin/env node
// Builds the Booker website into website/dist. No dependencies.
//
//   node website/build.mjs              build the site
//   node website/build.mjs --serve      build, then preview at http://localhost:4173
//   node website/build.mjs --store-zip  also write website/booker-webstore-upload.zip
//
// The build fills the pages in website/src from site.config.json and the
// extension's manifest, and zips ../extension so visitors can download it.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(here, 'src');
const DIST = path.join(here, 'dist');
const EXT = path.join(here, '..', 'extension');
const args = new Set(process.argv.slice(2));
const ZIP_NAME = 'booker-extension.zip';
const ZIP_FOLDER = 'booker-extension';

// ---------- zip (deflate, no dependencies) ----------
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// entries: [{ name: 'folder/file.js', data: Buffer }]
function zip(entries) {
  const now = new Date();
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const body = [];
  const directory = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const deflated = zlib.deflateRawSync(entry.data, { level: 9 });
    const useDeflate = deflated.length < entry.data.length;
    const data = useDeflate ? deflated : entry.data;
    const method = useDeflate ? 8 : 0;
    const crc = crc32(entry.data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(dosTime, 10);
    local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    body.push(local, name, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0x031e, 4); // made on Unix
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(dosTime, 12);
    central.writeUInt16LE(dosDate, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(entry.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE((0o100644 << 16) >>> 0, 38); // ordinary file, rw-r--r--
    central.writeUInt32LE(offset, 42);
    directory.push(central, name);
    offset += local.length + name.length + data.length;
  }
  const directoryBuf = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directoryBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...body, directoryBuf, end]);
}

function listFiles(dir, base = '') {
  const out = [];
  for (const item of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (item.name.startsWith('.')) continue; // .DS_Store and friends
    const rel = base ? `${base}/${item.name}` : item.name;
    if (item.isDirectory()) out.push(...listFiles(path.join(dir, item.name), rel));
    else if (item.isFile()) out.push(rel);
  }
  return out;
}

// ---------- templates ----------
const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// <!-- if name --> ... <!-- end --> keeps the block when the flag is set; <!-- if !name --> when it is not.
function render(html, vars, flags) {
  const out = html
    .replace(/<!--\s*if\s+(!?)(\w+)\s*-->([\s\S]*?)<!--\s*end\s*-->/g, (_, not, name, block) => {
      if (!(name in flags)) throw new Error(`Unknown flag "${name}" in a template`);
      return flags[name] !== (not === '!') ? block : '';
    })
    .replace(/\{\{(\w+)\}\}/g, (match, key) => {
      if (!(key in vars)) throw new Error(`Unknown value "${key}" in a template`);
      return escapeHtml(vars[key]);
    });
  return out;
}

function formatSize(bytes) {
  return bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

// ---------- build ----------
function build() {
  const config = JSON.parse(fs.readFileSync(path.join(here, 'site.config.json'), 'utf8'));
  const manifest = JSON.parse(fs.readFileSync(path.join(EXT, 'manifest.json'), 'utf8'));
  const clean = (v) => String(v || '').trim();
  const webStoreUrl = clean(config.webStoreUrl);
  const siteUrl = clean(config.siteUrl).replace(/\/+$/, '');
  const warnings = [];
  if (webStoreUrl && !/^https:\/\/(chromewebstore\.google\.com|chrome\.google\.com\/webstore)\//.test(webStoreUrl)) {
    warnings.push('webStoreUrl does not look like a Chrome Web Store link.');
  }
  if (!clean(config.contactEmail)) warnings.push('contactEmail is empty, so the privacy page has no contact address. The Chrome Web Store expects one.');

  // Start clean when possible; if the old build can't be removed, its files are overwritten below.
  try { fs.rmSync(DIST, { recursive: true, force: true }); } catch { /* keep going */ }
  fs.mkdirSync(DIST, { recursive: true });

  // The download: the extension folder, zipped inside one top-level folder.
  const files = listFiles(EXT);
  const read = (rel) => fs.readFileSync(path.join(EXT, rel));
  const download = zip(files.map((rel) => ({ name: `${ZIP_FOLDER}/${rel}`, data: read(rel) })));
  fs.writeFileSync(path.join(DIST, ZIP_NAME), download);
  if (args.has('--store-zip')) {
    // The Chrome Web Store wants manifest.json at the top level of the zip.
    const storeZip = path.join(here, 'booker-webstore-upload.zip');
    fs.writeFileSync(storeZip, zip(files.map((rel) => ({ name: rel, data: read(rel) }))));
    console.log(`Wrote ${path.relative(process.cwd(), storeZip)} for the Chrome Web Store dashboard`);
  }

  const vars = {
    version: manifest.version,
    zipName: ZIP_NAME,
    zipFolder: ZIP_FOLDER,
    zipSize: formatSize(download.length),
    webStoreUrl,
    sourceUrl: clean(config.sourceUrl),
    contactEmail: clean(config.contactEmail),
    siteUrl,
    privacyUpdated: clean(config.privacyUpdated),
  };
  const flags = { store: !!webStoreUrl, source: !!vars.sourceUrl, contact: !!vars.contactEmail, site: !!siteUrl };

  for (const rel of listFiles(SRC)) {
    const from = path.join(SRC, rel);
    const to = path.join(DIST, rel);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    if (rel.endsWith('.html')) fs.writeFileSync(to, render(fs.readFileSync(from, 'utf8'), vars, flags));
    else fs.copyFileSync(from, to);
  }
  fs.mkdirSync(path.join(DIST, 'icons'), { recursive: true });
  for (const icon of listFiles(path.join(EXT, 'icons'))) fs.copyFileSync(path.join(EXT, 'icons', icon), path.join(DIST, 'icons', icon));

  console.log(`Built website/dist for Booker ${manifest.version}: ${flags.store ? 'Add to Chrome links to the Web Store' : 'install is by download'} (${ZIP_NAME}, ${vars.zipSize}, ${files.length} files)`);
  for (const w of warnings) console.warn(`Note: ${w}`);
}

// ---------- local preview ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.png': 'image/png', '.woff2': 'font/woff2', '.zip': 'application/zip', '.txt': 'text/plain; charset=utf-8' };
function serve(port = 4173) {
  http.createServer((req, res) => {
    let rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (rel.endsWith('/')) rel += 'index.html';
    let file = path.join(DIST, rel);
    if (!file.startsWith(DIST)) { res.writeHead(403).end(); return; }
    if (!fs.existsSync(file) && fs.existsSync(`${file}.html`)) file += '.html'; // same clean URLs as Vercel
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found'); return; }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  }).listen(port, () => console.log(`Preview at http://localhost:${port}  (Ctrl+C to stop)`));
}

build();
if (args.has('--serve')) serve();

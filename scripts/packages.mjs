// Пакетные менеджеры: по каким идентификаторам приложение ставится одной командой.
// ИИ-агенту так проще и надёжнее, чем скачивать установщик: brew install, winget install, flatpak install, scoop install.
//
// Источники открытые, без ключей и аккаунтов:
//   Homebrew  formulae.brew.sh/api/cask.json и formula.json (весь каталог одним файлом)
//   winget    официальный индекс cdn.winget.microsoft.com/cache/source2.msix (SQLite внутри ZIP)
//             и манифесты пакетов в github.com/microsoft/winget-pkgs
//   Flathub   flathub.org/api/v2 (поиск и appstream)
//   Scoop     бакеты ScoopInstaller/Main и ScoopInstaller/Extras на GitHub
//
// Идентификатор принимается только с доказательством, что пакет — то самое приложение:
//   repo      в описании пакета есть ссылка на репозиторий приложения на GitHub
//             (для Flathub ещё и подтверждение разработчика через этот GitHub-аккаунт);
//   homepage  сайт пакета совпадает с сайтом из репозитория, и название совпадает.
// Бета-, ночные и прочие пробные сборки пропускаются.
//
//   node scripts/packages.mjs owner/repo [owner/repo ...]    проверить вручную (Node 22.13+ или --experimental-sqlite)

import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import vm from 'node:vm';

export const MANAGERS = ['brew', 'winget', 'flatpak', 'scoop'];
const UA = { 'User-Agent': 'appcommons-robot' };
const PRERELEASE = /(^|[.@\-_ ])(beta|nightly|preview|insiders?|canary|dev|alpha|rc|portable|unstable|next|edge|experimental|legacy)($|[.@\-_ ])/i;

export const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const host = url => { try { return new URL(url).hostname.replace(/^www\./, '').toLowerCase(); } catch { return ''; } };
const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Ссылка именно на этот репозиторий, а не на соседний с похожим началом имени
export const linksRepo = (text, repo) => new RegExp(`github\\.com/${escape(repo)}(?![\\w.-])`, 'i').test(text || '');
// Ссылка на репозиторий того же проекта под сборку для одной системы: owner/app-windows, owner/app-macos
const linksSibling = (text, repo) => new RegExp(`github\\.com/${escape(repo)}-(windows|win|macos|mac|linux|desktop|portable|binaries|builds?)(?![\\w.-])`, 'i').test(text || '');

// Какие имена считаются названием приложения: id каталога, название и имя репозитория,
// если оно не общее слово вроде desktop или core (иначе в кандидаты попадёт всё подряд)
const GENERIC = new Set(['app', 'apps', 'client', 'clients', 'core', 'desktop', 'web', 'android', 'ios', 'server', 'main', 'src', 'mobile']);
export function nameKeys(app) {
  const repoName = norm(app.repo.split('/')[1]);
  return new Set([app.id, app.name, GENERIC.has(repoName) ? '' : repoName].map(norm).filter(Boolean));
}

// Сайты, по которым не узнать приложение: хостинги кода
const CODE_HOSTS = /(^|\.)(github\.com|github\.io|gitlab\.com|codeberg\.org|sourceforge\.net)$/;
const sameSite = (a, b) => a && b && (a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`));

// Доказательство для одного кандидата: 'repo', 'homepage' или null.
// app.homepages — сайт из репозитория и официальные ссылки из LINKS в index.html
// Кроме сайта пакета годится любая ссылка из его описания: установщик или документация на официальном домене
export function evidence(app, { text = '', homepages = [], names = [] }) {
  if (linksRepo(text, app.repo)) return 'repo';
  const keys = nameKeys(app);
  const named = names.some(n => keys.has(norm(n)));
  if (named && linksSibling(text, app.repo)) return 'repo';
  const sites = (app.homepages || []).map(host).filter(h => h && !CODE_HOSTS.test(h));
  const urls = [...homepages, ...(String(text).match(/https?:\/\/[^\s"'<>)\]]+/g) || [])];
  if (named && sites.length && urls.some(u => sites.some(s => sameSite(host(u), s)))) return 'homepage';
  return null;
}

// Пробную сборку узнаём по имени без издателя: dev.zed.Zed на Flathub — обычная сборка, ActivityWatch.ActivityWatch.Beta — нет.
// tail: имя пакета без домена (Flathub) или издателя (winget)
// Из подтверждённых кандидатов один: сначала по ссылке на репозиторий, потом совпадение названия, потом короче
export function choose(app, found) {
  const keys = nameKeys(app);
  const rank = c => [c.via === 'repo' ? 0 : 1, c.names.some(n => keys.has(norm(n))) ? 0 : 1, c.prefer || 0, c.id.length];
  const cmp = (a, b) => { const x = rank(a), y = rank(b); for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0; };
  return found.filter(c => c.via && !PRERELEASE.test(c.tail ?? c.id)).sort(cmp)[0] || null;
}

async function getJSON(url, init) {
  const res = await fetch(url, { ...init, headers: { ...UA, ...init?.headers } });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}
// Нет файла — пустая строка; сбой сети или сервера — ошибка, чтобы не потерять прежние данные
async function getText(url) {
  const res = await fetch(url, { headers: UA });
  if (res.status === 404) return '';
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.text();
}

/* ---------- Homebrew ---------- */

export async function loadBrew() {
  const [casks, formulae] = await Promise.all([
    getJSON('https://formulae.brew.sh/api/cask.json'),
    getJSON('https://formulae.brew.sh/api/formula.json'),
  ]);
  return [
    ...casks.filter(c => !c.disabled && !c.deprecated).map(c => ({
      id: c.token, kind: 'cask', prefer: 0, names: [c.token, ...(c.name || [])],
      text: [c.url, c.homepage].join(' '), homepages: [c.homepage],
    })),
    ...formulae.filter(f => !f.disabled && !f.deprecated).map(f => ({
      id: f.name, kind: 'formula', prefer: 1, names: [f.name, ...(f.aliases || [])],
      text: [f.homepage, f.urls?.stable?.url, f.urls?.head?.url].join(' '), homepages: [f.homepage],
    })),
  ];
}

export function findBrew(app, brew) {
  const hit = choose(app, brew.map(c => ({ ...c, via: evidence(app, c) })));
  return hit && { id: hit.id, kind: hit.kind, via: hit.via };
}

/* ---------- winget ---------- */

// Официальный индекс: та же база, которую скачивает сам winget. В ней id, названия и последние версии
export async function loadWinget() {
  const res = await fetch('https://cdn.winget.microsoft.com/cache/source2.msix', { headers: UA });
  if (!res.ok) throw new Error(`winget: HTTP ${res.status}`);
  const dir = mkdtempSync(join(tmpdir(), 'appcommons-winget-'));
  try {
    writeFileSync(join(dir, 'source.msix'), Buffer.from(await res.arrayBuffer()));
    execFileSync('unzip', ['-q', '-o', join(dir, 'source.msix'), 'Public/index.db', '-d', dir]);
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(join(dir, 'Public', 'index.db'), { readOnly: true });
    const rows = db.prepare('SELECT id, name, moniker, latest_version AS version FROM packages').all();
    db.close();
    return rows;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Манифест пакета: в нём ссылки на сайт, репозиторий и установщики
async function wingetManifest({ id, version }) {
  const base = `https://raw.githubusercontent.com/microsoft/winget-pkgs/master/manifests/${id[0].toLowerCase()}/${id.replace(/\./g, '/')}/${version}/${id}`;
  const main = await getText(`${base}.yaml`);
  const locale = /DefaultLocale:\s*(\S+)/.exec(main)?.[1] || 'en-US';
  const [loc, inst] = await Promise.all([getText(`${base}.locale.${locale}.yaml`), getText(`${base}.installer.yaml`)]);
  const field = name => [...`${main}\n${loc}`.matchAll(new RegExp(`^\\s*${name}:\\s*(\\S+)`, 'gm'))].map(m => m[1]);
  return { text: [main, loc, inst].join('\n'), homepages: [...field('PackageUrl'), ...field('PublisherUrl')] };
}

export async function findWinget(app, index, manifest = wingetManifest) {
  const keys = nameKeys(app);
  const candidates = index
    .filter(p => !PRERELEASE.test(p.id.split('.').slice(1).join('.')) && [p.name, p.moniker, p.id.split('.').at(-1)].some(n => keys.has(norm(n))))
    .sort((a, b) => a.id.split('.').length - b.id.split('.').length || a.id.length - b.id.length)
    .slice(0, 6);
  const found = [];
  for (const p of candidates) {
    const m = await manifest(p);
    found.push({ id: p.id, tail: p.id.split('.').slice(1).join('.'), names: [p.name, p.moniker, p.id.split('.').at(-1)], via: evidence(app, { ...m, names: [p.name, p.moniker] }) });
    if (found.at(-1).via === 'repo') break;
  }
  const hit = choose(app, found);
  return hit && { id: hit.id, via: hit.via };
}

/* ---------- Flathub ---------- */

export async function findFlatpak(app, api = flathubApi) {
  const keys = nameKeys(app);
  const hits = (await api.search(app.name)).filter(h => keys.has(norm(h.name)) || keys.has(norm(h.app_id?.split('.').at(-1))));
  const found = [];
  for (const h of hits.slice(0, 4)) {
    const urls = Object.values((await api.appstream(h.app_id))?.urls || {});
    const owner = app.repo.split('/')[0].toLowerCase();
    const verified = h.verification_verified && h.verification_login_provider === 'github' && String(h.verification_login_name).toLowerCase() === owner;
    const names = [h.name, h.app_id.split('.').at(-1)];
    const via = verified ? 'repo' : evidence(app, { text: urls.join(' '), homepages: urls, names });
    found.push({ id: h.app_id, tail: h.app_id.split('.').slice(2).join('.'), names, via });
  }
  const hit = choose(app, found);
  return hit && { id: hit.id, via: hit.via };
}

export const flathubApi = {
  async search(query) {
    const data = await getJSON('https://flathub.org/api/v2/search', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query }),
    });
    return (data.hits || []).filter(h => h.type === 'desktop-application' || !h.type);
  },
  appstream: id => getJSON(`https://flathub.org/api/v2/appstream/${encodeURIComponent(id)}`).catch(() => null),
};

/* ---------- Scoop ---------- */

const SCOOP_BUCKETS = { main: 'ScoopInstaller/Main', extras: 'ScoopInstaller/Extras' };

// Список манифестов в бакете: один запрос к GitHub на бакет
export async function loadScoop(gh) {
  const out = {};
  for (const [bucket, repo] of Object.entries(SCOOP_BUCKETS)) {
    const { status, data } = await gh(`/repos/${repo}/git/trees/HEAD?recursive=1`);
    if (status !== 200 || !Array.isArray(data?.tree)) throw new Error(`scoop ${bucket}: HTTP ${status}`);
    out[bucket] = new Set(data.tree.map(t => /^bucket\/(.+)\.json$/.exec(t.path)?.[1]).filter(Boolean));
  }
  return out;
}

export async function findScoop(app, buckets, manifest = (bucket, name) => getText(`https://raw.githubusercontent.com/${SCOOP_BUCKETS[bucket]}/HEAD/bucket/${name}.json`)) {
  const found = [];
  for (const [bucket, names] of Object.entries(buckets)) {
    for (const name of names) {
      if (!nameKeys(app).has(norm(name))) continue;
      let m;
      try { m = JSON.parse(await manifest(bucket, name)); } catch { continue; }
      const text = JSON.stringify([m.homepage, m.url, m.architecture, m.checkver, m.autoupdate]);
      found.push({ id: bucket === 'main' ? name : `${bucket}/${name}`, names: [name], prefer: bucket === 'main' ? 0 : 1, via: evidence(app, { text, homepages: [m.homepage], names: [name] }) });
    }
  }
  const hit = choose(app, found);
  return hit && { id: hit.id, via: hit.via };
}

/* ---------- Всё вместе ---------- */

const OS_NAMES = { m: 'macOS', w: 'Windows', l: 'Linux', a: 'Android', i: 'iOS', b: 'Web' };

// Приложения каталога для поиска пакетов: встроенные из index.html (APPS, системы из DETAILS, сайты из LINKS)
// и добавленные роботом (catalog.json → sandbox, picks). homepages: { 'owner/repo': сайт из репозитория }
export function catalogApps(html, catalog = {}, homepages = {}) {
  const literal = name => {
    const m = new RegExp(`const ${name} = ([\\[{][\\s\\S]*?\\n  [\\]}]);`).exec(html);
    return m ? vm.runInNewContext(`(${m[1]})`) : null;
  };
  const DETAILS = literal('DETAILS') || {};
  const LINKS = literal('LINKS') || {};
  const apps = [...(literal('APPS') || []), ...(catalog.sandbox || []), ...(catalog.picks || [])];
  const seen = new Set();
  return apps.filter(a => a?.repo && !seen.has(a.repo) && seen.add(a.repo)).map(a => ({
    id: a.id, name: a.name, repo: a.repo,
    homepages: [homepages[a.repo], ...Object.values(LINKS[a.id] || {})].filter(Boolean),
    platforms: [...String(DETAILS[a.id]?.os ?? a.os ?? '')].map(c => OS_NAMES[c]).filter(Boolean),
  }));
}

// apps: [{ id, name, repo, homepages: [...], platforms: ['macOS','Windows','Linux',...] }]
// previous: прежние находки { 'owner/repo': { brew: {...}, winget: {...}, ... } }
// Если источник не ответил, по нему остаются прежние данные; если ответил и пакета нет, запись снимается.
export async function findPackages(apps, { gh, previous = {}, log = console.log, sources = {} } = {}) {
  const load = async (name, fn) => { try { return await fn(); } catch (error) { log(`${name}: ${error.message}, оставляю прежние данные`); return null; } };
  const brew = await load('Homebrew', sources.brew || loadBrew);
  const winget = await load('winget', sources.winget || loadWinget);
  const scoop = await load('Scoop', sources.scoop || (() => loadScoop(gh)));
  const flathub = sources.flathub || flathubApi;
  const out = {};
  const one = async app => {
    const prev = previous[app.repo] || {};
    const on = os => app.platforms.includes(os);
    const entry = {};
    // Источник недоступен или запрос по приложению упал — остаётся прежний идентификатор
    const run = async (key, index, wanted, find) => {
      if (index === null) { if (prev[key]) entry[key] = prev[key]; return; }
      if (!wanted) return;
      try {
        const hit = await find();
        if (hit) entry[key] = hit;
      } catch (error) {
        log(`${key} ${app.repo}: ${error.message}, оставляю прежние данные`);
        if (prev[key]) entry[key] = prev[key];
      }
    };
    await run('brew', brew, on('macOS') || on('Linux'), () => findBrew(app, brew));
    await run('winget', winget, on('Windows'), () => findWinget(app, winget));
    await run('scoop', scoop, on('Windows'), () => findScoop(app, scoop));
    await run('flatpak', flathub, on('Linux'), () => findFlatpak(app, flathub));
    const safe = safePackages(entry);
    if (Object.keys(safe).length) out[app.repo] = safe;
  };
  // По четыре приложения сразу: быстрее, но без лишней нагрузки на чужие серверы
  const queue = [...apps];
  await Promise.all(Array.from({ length: 4 }, async () => { while (queue.length) await one(queue.shift()); }));
  return out;
}

// Идентификаторы попадают в команды, которые агент выполнит в терминале: только безопасные символы
export const SAFE_ID = {
  brew: /^[a-z0-9][a-z0-9+._@-]{0,99}$/,
  winget: /^[A-Za-z0-9][A-Za-z0-9+._-]{0,99}$/,
  scoop: /^(extras\/)?[A-Za-z0-9][A-Za-z0-9+._-]{0,99}$/,
  flatpak: /^[A-Za-z][A-Za-z0-9_-]*(\.[A-Za-z0-9_-]+){2,}$/,
};
export const safePackages = (found = {}) => Object.fromEntries(MANAGERS
  .filter(key => typeof found[key]?.id === 'string' && SAFE_ID[key].test(found[key].id) && (key !== 'brew' || ['cask', 'formula'].includes(found[key].kind)))
  .map(key => [key, found[key]]));

// Готовые команды установки для агентов и людей
export function installCommands(raw = {}) {
  const found = safePackages(raw);
  const out = [];
  if (found.brew) out.push({
    manager: 'homebrew', id: found.brew.id, kind: found.brew.kind,
    platforms: found.brew.kind === 'cask' ? ['macOS'] : ['macOS', 'Linux'],
    command: `brew install ${found.brew.kind === 'cask' ? '--cask ' : ''}${found.brew.id}`,
  });
  if (found.winget) out.push({ manager: 'winget', id: found.winget.id, platforms: ['Windows'], command: `winget install --id ${found.winget.id} --exact` });
  if (found.scoop) {
    const [bucket] = found.scoop.id.includes('/') ? found.scoop.id.split('/') : [];
    out.push({ manager: 'scoop', id: found.scoop.id, platforms: ['Windows'], command: `${bucket ? `scoop bucket add ${bucket}; ` : ''}scoop install ${found.scoop.id}` });
  }
  if (found.flatpak) out.push({ manager: 'flathub', id: found.flatpak.id, platforms: ['Linux'], command: `flatpak install flathub ${found.flatpak.id}` });
  return out;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const { gh } = await import('./github.mjs');
  const repos = process.argv.slice(2);
  const apps = [];
  for (const repo of repos) {
    const { data } = await gh(`/repos/${repo}`);
    apps.push({ id: repo.split('/')[1].toLowerCase(), name: data?.name || repo.split('/')[1], repo: data?.full_name || repo, homepages: [data?.homepage].filter(Boolean), platforms: ['macOS', 'Windows', 'Linux'] });
  }
  const found = await findPackages(apps, { gh });
  for (const app of apps) console.log(app.repo, JSON.stringify(found[app.repo] || {}), installCommands(found[app.repo]).map(c => c.command).join(' | '));
}

#!/usr/bin/env node
// Робот AppCommons. Работает в GitHub Actions и ведёт каталог без участия людей:
// проверяет заявки, считает голоса, публикует и снимает приложения, скрывает их по жалобам,
// добавляет одобренные находки разведчика (scripts/scout.mjs), обновляет звёзды и собирает файлы
// для кнопки «Скачать». Результат записывается в catalog.json, его читает страница.
//
//   node scripts/robot.mjs              полный проход
//   node scripts/robot.mjs --dry-run    то же, но без записи в GitHub: меняется только catalog.json на диске
//
// Нужны GITHUB_TOKEN и GITHUB_REPOSITORY, в Actions их задаёт GitHub. Правила лежат в rules.json.
// Тексты заявок недоверенные: робот не исполняет их и не передаёт в shell, а собирает записи
// каталога только из проверенных полей. Отвечает робот на языке формы, тексты в robot-i18n.mjs.

import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { FORM_LABELS, formatDate, msg } from './robot-i18n.mjs';
import { fetchReleases, pickDownloads } from './downloads.mjs';
import { gh, ghAll, graphqlRepos, hasToken, requestCount } from './github.mjs';
import { LANGS, createTranslator } from './translate.mjs';
import { applyManifest, fetchManifest } from './manifest.mjs';
import { catalogApps, findPackages } from './packages.mjs';
import { appFinder, readFeedback, tallyFeedback } from './feedback.mjs';
import { readRequest, requestKey } from './requests.mjs';
import { accessKeys, accessText, readAccess } from './mcp-access.mjs';
import { mcpEntry, packageFacts, packageProblems, parsePackage } from './mcp-package.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const HOME = process.env.GITHUB_REPOSITORY || 'NickGBar/AppCommons';
const BOT = process.env.ROBOT_LOGIN || 'github-actions[bot]';
const DRY = process.argv.includes('--dry-run');
const NOW = process.env.ROBOT_NOW ? new Date(process.env.ROBOT_NOW) : new Date(); // ROBOT_NOW нужен только тестам
const DAY = 24 * 3600 * 1000;
const MARK = 'appcommons-robot';
// Так метка называлась до переименования VibeMarket → AppCommons: старые заявки читаются по ней
const OLD_MARK = 'vibemarket-robot';

const LABELS = {
  'update-vote': ['1D76DB', 'Голосование за новую версию MCP-сервера'],
  submission: ['0A84FF', 'Заявка в песочницу'],
  candidate: ['FFD60A', 'Прошла проверку, идёт голосование'],
  invalid: ['FF453A', 'Не прошла проверку, нужно исправить'],
  accepted: ['30D158', 'Опубликовано в песочнице'],
  rejected: ['8E8E93', 'Не набрала голосов'],
  blocked: ['1C1C1E', 'Снято мейнтейнером'],
  report: ['FF9F0A', 'Жалоба на приложение'],
  feedback: ['BF5AF2', 'Отклик: заработало ли приложение'],
  // Ставит только робот: по этой метке он узнаёт проверенные отклики среди закрытых задач
  'feedback-counted': ['8E8E93', 'Отклик учтён'],
  request: ['FFB340', 'Просьба: нужно такое приложение'],
  scout: ['5E5CE6', 'Находка робота-разведчика'],
  approved: ['64D2FF', 'Мейнтейнер одобрил: добавить находку в каталог, заявку в песочницу'],
};

// Заголовок поля формы → поле и язык. Формы на всех языках присылают поля как «### Заголовок».
const LABEL_INDEX = new Map(Object.entries(FORM_LABELS)
  .flatMap(([lang, labels]) => Object.entries(labels).map(([field, label]) => [label, { field, lang }])));

// Те же id и цвета, что PALETTE в index.html. Названия цветов, платформ и категорий на всех языках
// робот берёт из словарей сайта, поэтому в заявке подойдёт и «green», и «Зелёный», и «绿色».
const PALETTE = [
  ['blue', '#4AA8FF', '#0A5BD6'], ['purple', '#A99BFF', '#5E4BD8'], ['pink', '#FF6FA8', '#B3165A'], ['orange', '#FFA24D', '#E8590C'],
  ['yellow', '#FFD166', '#E98A15'], ['green', '#63D471', '#178A3B'], ['teal', '#3FD1C4', '#0E7C86'], ['graphite', '#5A5A60', '#1A1A1C'],
];
const OS_IDS = { m: 'macos', w: 'windows', l: 'linux', a: 'android', i: 'ios', b: 'web' };

const rules = JSON.parse(await readFile(`${ROOT}rules.json`, 'utf8'));
const age = date => (NOW - new Date(date)) / DAY;
const norm = text => String(text || '').toLowerCase().replace(/ё/g, 'е').trim();
const oneLine = (value, max) => String(value || '')
  .replace(/[\u0000-\u001f\u007f]+/g, ' ')
  .replace(/\s+/g, ' ')
  .trim()
  .slice(0, max);
// Проблема заявки хранится как [ключ, переменные] и превращается в текст на языке заявки
const render = (lang, problems) => problems.map(([key, vars]) => msg(lang, key, vars));

/* ---------- GitHub ---------- */
// gh, ghAll и graphqlRepos — в scripts/github.mjs

// В режиме --dry-run всё, что меняет GitHub, только печатается
async function change(description, action) {
  if (DRY) { console.log(`[dry-run] ${description}`); return null; }
  console.log(description);
  return action();
}

async function ensureLabels() {
  const existing = new Set((await ghAll(`/repos/${HOME}/labels`)).map(l => l.name));
  for (const [name, [color, description]] of Object.entries(LABELS)) {
    if (!existing.has(name)) await change(`метка ${name}`, () => gh(`/repos/${HOME}/labels`, { method: 'POST', body: { name, color, description } }));
  }
}

const hasLabel = (issue, name) => issue.labels.some(l => (l.name || l) === name);

async function setLabels(issue, add = [], remove = []) {
  for (const name of add) {
    if (hasLabel(issue, name)) continue;
    await change(`#${issue.number}: +${name}`, () => gh(`/repos/${HOME}/issues/${issue.number}/labels`, { method: 'POST', body: { labels: [name] } }));
    issue.labels.push({ name });
  }
  for (const name of remove) {
    if (!hasLabel(issue, name)) continue;
    await change(`#${issue.number}: -${name}`, () => gh(`/repos/${HOME}/issues/${issue.number}/labels/${encodeURIComponent(name)}`, { method: 'DELETE', allow: [404] }));
    issue.labels = issue.labels.filter(l => (l.name || l) !== name);
  }
}

async function closeIssue(issue, reason) {
  await change(`#${issue.number}: закрыть (${reason})`, () => gh(`/repos/${HOME}/issues/${issue.number}`, { method: 'PATCH', body: { state: 'closed', state_reason: reason } }));
}

// У каждой заявки один комментарий робота: текст для людей и служебные данные в HTML-комментарии.
// Доверяем только комментариям самого робота, иначе можно было бы подделать дату начала голосования.
async function robotComment(issue) {
  const comments = await ghAll(`/repos/${HOME}/issues/${issue.number}/comments`);
  const mark = m => `<!-- ${m} `;
  const own = comments.find(c => c.user?.login === BOT && [MARK, OLD_MARK].some(m => c.body?.includes(mark(m))));
  if (!own) return { comment: null, meta: null };
  try {
    const found = own.body.includes(mark(MARK)) ? MARK : OLD_MARK;
    return { comment: own, meta: JSON.parse(own.body.split(mark(found))[1].split(' -->')[0]) };
  } catch {
    return { comment: own, meta: null };
  }
}

async function writeComment(issue, comment, text, meta) {
  const body = `${text}\n\n<!-- ${MARK} ${JSON.stringify(meta)} -->`;
  if (comment?.body === body) return;
  if (comment) await change(`#${issue.number}: обновить комментарий`, () => gh(`/repos/${HOME}/issues/comments/${comment.id}`, { method: 'PATCH', body: { body } }));
  else await change(`#${issue.number}: комментарий`, () => gh(`/repos/${HOME}/issues/${issue.number}/comments`, { method: 'POST', body: { body } }));
}

/* ---------- Данные ---------- */

async function loadSite() {
  const html = await readFile(`${ROOT}index.html`, 'utf8');
  const cats = Object.fromEntries([...html.matchAll(/\{ id: '([a-z]+)',\s+name: '([^']+)',\s+sub: '/g)].map(m => [m[1], m[2]]));
  // Словари сайта: русский встроен в index.html, остальные языки в locales/*.json
  const dictionaries = [{ ui: JSON.parse(html.match(/<script type="application\/json" id="i18n-ru">([\s\S]*?)<\/script>/)?.[1] || '{}') }];
  for (const file of (await readdir(`${ROOT}locales`).catch(() => [])).filter(f => f.endsWith('.json'))) {
    try { dictionaries.push(JSON.parse(await readFile(`${ROOT}locales/${file}`, 'utf8'))); } catch { /* битый перевод не мешает роботу */ }
  }
  const names = (entries) => new Map(entries.filter(([name]) => name).map(([name, value]) => [norm(name), value]));
  return {
    repos: [...new Set([...html.matchAll(/repo: '([^']+)', stars: \d+, lic:/g)].map(m => m[1]))],
    // Приложения из index.html: отклики называют их по id, названию или репозиторию
    apps: [...html.matchAll(/\{ id: '([a-z0-9-]+)', name: '((?:[^'\\]|\\.)*)', cat: '[a-z]+', repo: '([^']+)'/g)].map(m => ({ id: m[1], name: m[2].replace(/\\(.)/g, '$1'), repo: m[3] })),
    ids: new Set([...html.matchAll(/\{ id: '([a-z0-9-]+)', name:/g)].map(m => m[1])),
    // Находки, переведённые вручную (PICK_RU в index.html и picks в locales/*.json)
    pickRu: new Set([.../const PICK_RU = \{([\s\S]*?)\n  \};/.exec(html)?.[1].matchAll(/^\s+"([a-z0-9-]+)": \{/gm) || []].map(m => m[1])),
    cats,
    catNames: names(Object.entries(cats).flatMap(([id, label]) => [[id, id], [label, id], ...dictionaries.map(d => [d.cats?.[id]?.name, id])])),
    colorNames: names(PALETTE.flatMap(([id], i) => [[id, i], ...dictionaries.map(d => [d.ui?.[`color.${i}`], i])])),
    osNames: names([...Object.entries(OS_IDS).flatMap(([code, id]) => [[id, code], ...dictionaries.map(d => [d.ui?.[`os.${code}`], code])]), ['веб', 'b'], ['браузер', 'b'], ['browser', 'b']]),
  };
}

async function loadCatalog() {
  try {
    return JSON.parse(await readFile(`${ROOT}catalog.json`, 'utf8'));
  } catch {
    return { version: 1, sandbox: [] };
  }
}

function parseForm(body) {
  const form = {};
  let lang = null;
  for (const part of String(body || '').replace(/\r\n/g, '\n').split(/^### /m).slice(1)) {
    const newline = part.indexOf('\n');
    const hit = LABEL_INDEX.get(part.slice(0, newline === -1 ? undefined : newline).trim());
    if (!hit) continue;
    const value = newline === -1 ? '' : part.slice(newline + 1).trim();
    form[hit.field] = value === '_No response_' ? '' : value;
    lang ||= hit.lang;
  }
  return { form, lang: lang || 'en' };
}

const parseRepo = value => {
  const m = /^(?:https?:\/\/)?(?:www\.)?(?:github\.com\/)?([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?(?:[/?#\s].*)?$/.exec(String(value || '').trim());
  return m && m[1].toLowerCase() !== 'github.com' ? `${m[1]}/${m[2]}` : '';
};

const repoCache = new Map();
// Где работает веб-приложение: сайт из настроек репозитория или его GitHub Pages. И то и другое задаёт только владелец
function webAddress(data) {
  let url = null;
  try { url = new URL(data.homepage); } catch { /* сайта нет или это не адрес */ }
  if (url?.protocol === 'https:' && !url.username && /^[a-z0-9.-]+\.[a-z]{2,}$/.test(url.hostname) && !/(^|\.)github\.com$/.test(url.hostname) && url.href.length <= 200) return url.href;
  const [owner, name] = data.full_name.split('/');
  if (!data.has_pages) return '';
  return `https://${owner.toLowerCase()}.github.io/${name.toLowerCase() === `${owner.toLowerCase()}.github.io` ? '' : `${name}/`}`;
}

async function repoFacts(slug) {
  const key = slug.toLowerCase();
  if (repoCache.has(key)) return repoCache.get(key);
  const { data } = await gh(`/repos/${slug}`, { allow: [404, 451] });
  let facts = { missing: true };
  if (data) {
    const release = rules.repo.requireRelease
      ? (await gh(`/repos/${data.full_name}/releases/latest`, { allow: [404] })).status === 200
      : true;
    facts = {
      repo: data.full_name,
      name: data.name,
      private: data.private,
      archived: data.archived,
      fork: data.fork,
      license: data.license?.spdx_id && data.license.spdx_id !== 'NOASSERTION' ? data.license.spdx_id : '',
      topics: data.topics || [],
      createdAt: data.created_at,
      stars: data.stargazers_count,
      release,
      web: webAddress(data),
    };
  }
  repoCache.set(key, facts);
  return facts;
}

// Базовые требования, которые проверяются и при подаче, и у опубликованных приложений
function repoBreaks(f) {
  if (f.missing) return [['missing']];
  const out = [];
  if (f.private) out.push(['private']);
  if (f.archived) out.push(['archived']);
  if (!rules.repo.licenses.includes(f.license)) out.push(f.license ? ['license', { spdx: f.license }] : ['noLicense']);
  return out;
}

// author — кто подал заявку, web — в заявке указано, что приложение работает в браузере
function repoProblems(f, kind = 'app', { author = '', web = false } = {}) {
  const out = repoBreaks(f);
  if (f.missing) return out;
  if (f.fork && !rules.repo.allowForks) out.push(['fork']);
  // Тема доказывает права на репозиторий. Владельцу она не нужна: его аккаунт уже подтвердил GitHub
  const owner = f.repo.split('/')[0].toLowerCase() === author.toLowerCase();
  if (rules.repo.requireTopic && !owner && !f.topics.includes(rules.repo.requireTopic)) out.push(['topic', { topic: rules.repo.requireTopic }]);
  if (age(f.createdAt) < rules.repo.minAgeDays) out.push(['age', { days: rules.repo.minAgeDays, from: new Date(f.createdAt).getTime() + rules.repo.minAgeDays * DAY }]);
  // У MCP-сервера вместо релиза — опубликованный пакет (kindProblems)
  if (kind === 'app' && !f.release && !(web && f.web)) out.push(['release']);
  return out;
}

/* ---------- Виды записей ---------- */
// app — приложение для людей, mcp-server — MCP-сервер для ИИ-агентов (rules.json → kinds).
// Пустое поле «Вид» значит приложение: старые формы и находки его не знают.
const KIND_WORDS = { app: 'app', application: 'app', 'приложение': 'app', 'aplicación': 'app', 'aplicacion': 'app', '应用': 'app' };
function kindOf(value) {
  const word = norm(value).replace(/\s*\(.*$/, '');
  if (!word) return 'app';
  if (/^mcp([\s-]|$)/.test(word)) return rules.kinds?.['mcp-server'] ? 'mcp-server' : null;
  return KIND_WORDS[word] || null;
}
const isApp = entry => !entry.kind || entry.kind === 'app';
// Записи того же вида с этим репозиторием: у проекта могут быть и приложение, и отдельный MCP-сервер
const sameKind = kind => entry => (kind === 'app' ? isApp(entry) : entry.kind === kind);

// Пакет MCP-сервера: есть в npm или PyPI, ссылается на этот репозиторий, его можно запустить.
// Возвращает проблемы и запись mcp для каталога.
const packageCache = new Map();
async function kindProblems(kind, form, repo) {
  if (kind !== 'mcp-server') return { problems: [], mcp: null };
  const pkg = parsePackage(form.package);
  if (!pkg || !(rules.kinds['mcp-server'].registries || []).includes(pkg.registry)) return { problems: [['packageFormat']], mcp: null };
  if (!repo) return { problems: [], mcp: null };
  const key = `${pkg.registry}:${pkg.name}:${repo}`.toLowerCase();
  if (!packageCache.has(key)) {
    packageCache.set(key, await packageFacts(pkg, repo).catch(error => {
      console.warn(`${pkg.registry}:${pkg.name}: ${error.message}`);
      return { unavailable: true };
    }));
  }
  const facts = packageCache.get(key);
  // Реестр не ответил: решение по записи откладывается до следующего прохода
  if (facts.unavailable) return { problems: [], mcp: null, unavailable: true };
  const problems = packageProblems(facts, pkg);
  return { problems, mcp: problems.length ? null : mcpEntry(facts) };
}

const fingerprint = issue => createHash('sha256').update(`${issue.title}\n${issue.body || ''}`).digest('hex').slice(0, 16);

/* ---------- Заявки ---------- */

// Название совпадает с именем другого репозитория автора, а не этого: его подставила форма для прошлой заявки
function sameName(other, name, repo) {
  const plain = text => norm(text).replace(/[\s_.-]+/g, '');
  const otherRepo = parseRepo(parseForm(other.body).form.repo);
  if (!repo || !otherRepo || otherRepo.toLowerCase() === repo.toLowerCase()) return false;
  return plain(otherRepo.split('/')[1]) === plain(name) && plain(repo.split('/')[1]) !== plain(name);
}

async function checkSubmission(issue, ctx) {
  const { form, lang } = parseForm(issue.body);
  const problems = [];
  const repo = parseRepo(form.repo);
  const name = oneLine(form.name, 60);
  const desc = oneLine(form.desc, 120);
  const about = oneLine(form.about, 800);
  // Подходит id категории, её название на любом языке сайта или «dev (Разработка)» целиком
  const category = ctx.site.catNames.get(norm(form.category)) || ctx.site.catNames.get(norm(form.category).split(/[\s(]/)[0]);
  const kind = kindOf(form.kind);
  if (!repo) problems.push(['repoFormat']);
  if (!kind) problems.push(['kind']);
  if (name.length < 2 || name.length > 40) problems.push(['nameLength']);
  if (desc.length < 10 || desc.length > 90) problems.push(['descLength']);
  if (about.length > 600) problems.push(['aboutLength']);
  if (!category) problems.push(['category', { list: Object.keys(ctx.site.cats).join(', ') }]);
  const os = [...new Set(String(form.platforms || '').split(/[,;\n、，]/).map(p => ctx.site.osNames.get(norm(p))).filter(Boolean))].join('');
  // Название осталось от прошлой заявки того же автора: в каталог попал бы чужой текст
  const twin = ctx.submissions?.find(i => i.number < issue.number && i.user.login === issue.user.login && sameName(i, name, repo));
  if (twin) problems.push(['sameName', { n: twin.number, name }]);
  if ((String(form.consents || '').match(/^- \[x\]/gim) || []).length < 3) problems.push(['consents']);

  let facts = null;
  let mcp = null;
  let unavailable = false;
  if (repo) {
    facts = await repoFacts(repo);
    problems.push(...repoProblems(facts, kind || 'app', { author: issue.user.login, web: os.includes('b') }));
    const key = (facts.repo || repo).toLowerCase();
    const same = sameKind(kind || 'app');
    if (((kind || 'app') === 'app' && ctx.site.repos.some(r => r.toLowerCase() === key)) || ctx.catalog.picks.some(a => same(a) && a.repo.toLowerCase() === key)
      || ctx.catalog.sandbox.some(a => same(a) && a.repo.toLowerCase() === key && a.issue !== issue.number)) {
      problems.push(['duplicate']);
    } else if (ctx.candidates.some(c => c.number !== issue.number && c.repo.toLowerCase() === key && (c.kind || 'app') === (kind || 'app'))) {
      problems.push(['votingElsewhere']);
    }
  }
  if (kind && !facts?.missing) {
    const checked = await kindProblems(kind, form, facts?.repo || repo);
    problems.push(...checked.problems);
    mcp = checked.mcp;
    unavailable = Boolean(checked.unavailable);
  }
  const busy = ctx.candidates.filter(c => c.number !== issue.number && c.author === issue.user.login).length;
  if (busy >= rules.limits.candidatesPerAuthor) {
    problems.push(['busy', { n: busy }]);
  }

  const glyph = /^[a-z0-9]{1,20}$/.test(norm(form.glyph)) ? norm(form.glyph) : 'blocks';
  const app = {
    name,
    cat: category || 'dev',
    repo: facts?.repo || repo,
    stars: facts?.stars || 0,
    lic: facts?.license || '',
    glyph,
    c: PALETTE[ctx.site.colorNames.get(norm(form.color)) ?? 7].slice(1),
    desc,
    about,
    os,
    // Веб-приложение без релиза открывается кнопкой по этому адресу
    ...((kind || 'app') === 'app' && !facts?.release && os.includes('b') && facts?.web && { web: facts.web }),
    ...(kind && kind !== 'app' && { kind, ...(mcp && { mcp }) }),
  };
  return { problems, app, lang, unavailable };
}

function candidateText(meta) {
  const v = rules.voting;
  return msg(meta.lang, 'candidate', {
    openEnded,
    others: `${siteURL()}${meta.lang}/#sandbox`,
    until: formatDate(meta.lang, new Date(meta.since).getTime() + v.days * DAY),
    voterAge: v.voterMinAgeDays,
    needed: v.votesNeeded,
    weight: v.downvoteWeight,
  });
}

const problemList = (lang, problems) => [msg(lang, 'invalid'), '', ...render(lang, problems).map(p => `- ${p}`)].join('\n');

async function review(issue, ctx) {
  const { comment, meta } = await robotComment(issue);
  const print = fingerprint(issue);
  const sameText = meta?.print === print;
  // Отклонённую заявку проверяем каждый проход: тема, лицензия, релиз и возраст меняются в репозитории, а не в её тексте
  if (sameText && meta.status !== 'invalid') return meta;
  const { problems, app, lang, unavailable } = await checkSubmission(issue, ctx);
  if (unavailable) return meta || { status: 'waiting' };
  if (problems.length) {
    const next = { status: 'invalid', print, lang };
    await setLabels(issue, ['invalid'], ['candidate']);
    await writeComment(issue, comment, problemList(lang, problems), next);
    return next;
  }
  // Голосуют за конкретный пакет: другой пакет в том же репозитории — новое голосование
  const pkg = app.mcp && `${app.mcp.registry}:${app.mcp.package}`;
  const keep = meta?.status === 'candidate' && meta.repo?.toLowerCase() === app.repo.toLowerCase() && (!meta.package || meta.package === pkg);
  const next = { status: 'candidate', print, lang, repo: app.repo, ...(app.kind && { kind: app.kind }), ...(pkg && { package: pkg, version: (keep && meta.version) || app.mcp.version }), since: keep ? meta.since : NOW.toISOString() };
  await setLabels(issue, ['candidate'], ['invalid']);
  await writeComment(issue, comment, candidateText(next), next);
  // Правка комментария не приходит автору уведомлением, а голосование уже идёт
  if (sameText) await change(`#${issue.number}: уведомить автора`, () => gh(`/repos/${HOME}/issues/${issue.number}/comments`, { method: 'POST', body: { body: msg(lang, 'recheckPassed', { author: issue.user.login }) } }));
  return next;
}

const voterCache = new Map();
async function eligibleVoter(login) {
  if (!voterCache.has(login)) {
    const { data } = await gh(`/users/${encodeURIComponent(login)}`, { allow: [404] });
    voterCache.set(login, Boolean(data && data.type === 'User' && age(data.created_at) >= rules.voting.voterMinAgeDays));
  }
  return voterCache.get(login);
}

async function countVotes(issue, since) {
  const byUser = new Map();
  for (const r of await ghAll(`/repos/${HOME}/issues/${issue.number}/reactions`)) {
    if (!['+1', '-1'].includes(r.content) || !r.user || new Date(r.created_at) < since) continue;
    if (r.user.login === issue.user.login) continue;
    byUser.set(r.user.login, (byUser.get(r.user.login) || new Set()).add(r.content));
  }
  let up = 0, down = 0;
  for (const [login, votes] of byUser) {
    if (votes.size !== 1 || !(await eligibleVoter(login))) continue;
    if (votes.has('+1')) up++; else down++;
  }
  return { up, down };
}

function uniqueId(name, catalog, site) {
  const base = `sb-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'app'}`;
  let id = base;
  for (let n = 2; site.ids.has(id) || catalog.sandbox.some(a => a.id === id) || catalog.picks.some(a => a.id === id); n++) id = `${base}-${n}`;
  return id;
}

const votePassed = votes => votes.up >= rules.voting.votesNeeded && votes.up - rules.voting.downvoteWeight * votes.down >= rules.voting.votesNeeded;

// Голосование за новые приложения и серверы идёт без срока (rules.json → voting.openEnded): voting.days — самый ранний
// день решения, а дальше оно ждёт, пока проект не пройдёт или против не наберётся votesNeeded голосов.
// Возвращает: early — решать ещё рано, over — пора подводить итог, closesAt — дата для страницы, null у бессрочного
const openEnded = Boolean(rules.voting.openEnded);
function votingState(since, votes) {
  const end = new Date(since.getTime() + rules.voting.days * DAY);
  const early = NOW < end;
  const decided = votePassed(votes) || votes.down >= rules.voting.votesNeeded;
  return { early, over: !early && (!openEnded || decided), closesAt: openEnded ? null : end.toISOString() };
}

// Мейнтейнер одобрил заявку меткой approved: приложение попадает в песочницу без голосования, но с теми же проверками.
// Если что-то ещё не так, автор один раз узнаёт, что проект ждут, а публикация произойдёт сама после исправления.
// MCP-серверов это не касается: их пропускает только голосование. false — заявка идёт обычным путём.
async function admit(issue, ctx) {
  const { problems, app, lang, unavailable } = await checkSubmission(issue, { ...ctx, candidates: [] });
  if (app.kind || unavailable) return false;
  const { comment, meta } = await robotComment(issue);
  const own = { ...meta, lang, repo: app.repo };
  if (problems.length) {
    await setLabels(issue, ['invalid'], ['candidate']);
    await writeComment(issue, comment, problemList(lang, problems), { ...own, status: 'invalid', print: '', told: true });
    if (!meta?.told) await change(`#${issue.number}: проект одобрен, сказать автору, что осталось`, () => gh(`/repos/${HOME}/issues/${issue.number}/comments`, { method: 'POST', body: { body: [msg(lang, 'admitWait', { author: issue.user.login }), '', ...render(lang, problems).map(p => `- ${p}`)].join('\n') } }));
    return true;
  }
  const entry = publish(issue, app, lang, 0, ctx);
  await writeComment(issue, comment, publishedText(lang, '', entry), { ...own, status: 'accepted' });
  await change(`#${issue.number}: опубликовано по решению мейнтейнера`, () => gh(`/repos/${HOME}/issues/${issue.number}/comments`, { method: 'POST', body: { body: msg(lang, 'admitted', { author: issue.user.login, url: `${siteURL()}${lang}/app/${entry.id}/` }) } }));
  await setLabels(issue, ['accepted'], ['candidate', 'invalid', 'rejected', 'approved']);
  await closeIssue(issue, 'completed');
  return true;
}

function publish(issue, app, lang, votes, ctx) {
  const entry = { id: uniqueId(app.repo.split('/')[1], ctx.catalog, ctx.site), ...app, issue: issue.number, author: issue.user.login, lang, votes, addedAt: NOW.toISOString(), checkedAt: NOW.toISOString() };
  ctx.catalog.sandbox.push(entry);
  return entry;
}

// Итог для автора: ссылка на страницу и готовая строка со значком для README, та же, что на странице приложения (index.html)
function publishedText(lang, tally, { id }) {
  const page = code => `${siteURL()}${code}/app/${id}/`;
  return `${msg(lang, 'accepted', { tally })}\n\n${msg(lang, 'published', { url: page(lang), badge: `[![Available on AppCommons](${siteURL()}badge.svg)](${page('en')})` })}`;
}

async function finishVoting(issue, meta, votes, ctx) {
  const v = rules.voting;
  const lang = meta.lang || parseForm(issue.body).lang;
  const tally = msg(lang, 'tally', votes);
  const { comment } = await robotComment(issue);
  if (votePassed(votes)) {
    repoCache.clear();
    const { problems, app, unavailable } = await checkSubmission(issue, { ...ctx, candidates: [] });
    if (unavailable) return;
    const breaks = problems.filter(([key]) => key !== 'busy');
    if (app.mcp && !breaks.length) {
      const voted = await votedVersion(app.mcp, meta.version, app.repo);
      if (!voted) return;
      breaks.push(...voted.problems);
      app.mcp = voted.mcp;
    }
    if (!breaks.length) {
      const entry = publish(issue, app, lang, votes.up, ctx);
      await writeComment(issue, comment, publishedText(lang, tally, entry), { ...meta, status: 'accepted' });
      await setLabels(issue, ['accepted'], ['candidate']);
      await closeIssue(issue, 'completed');
      return;
    }
    await writeComment(issue, comment, [msg(lang, 'broken', { tally }), '', ...render(lang, breaks).map(p => `- ${p}`), '', msg(lang, 'brokenHint')].join('\n'), { ...meta, status: 'invalid', print: '' });
    await setLabels(issue, ['invalid'], ['candidate']);
    return;
  }
  await writeComment(issue, comment, msg(lang, 'rejected', { tally, needed: v.votesNeeded, weight: v.downvoteWeight }), { ...meta, status: 'rejected' });
  await setLabels(issue, ['rejected'], ['candidate']);
  await closeIssue(issue, 'not_planned');
}

/* ---------- Находки разведчика ---------- */

// Задачу с находкой заводит scripts/scout.mjs, мейнтейнер правит поля и ставит approved.
// Метки ставят только люди с правами на репозиторий, поэтому approved — достаточное подтверждение.
// Так же можно добавить приложение вручную: завести задачу с теми же полями и метками scout и approved.
const siteURL = () => {
  const [owner, name] = HOME.split('/');
  return `https://${owner.toLowerCase()}.github.io/${name}/`;
};

function pickId(name, repo, ctx) {
  const slug = text => String(text).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  const base = slug(name) || slug(repo.split('/')[1]) || 'app';
  const taken = id => ctx.site.ids.has(id) || ctx.catalog.sandbox.some(a => a.id === id) || ctx.catalog.picks.some(a => a.id === id);
  let id = base;
  for (let n = 2; taken(id); n++) id = `${base}-${n}`;
  return id;
}

// Карточка автора из appcommons.json в его репозитории (scripts/manifest.mjs). Файла нет — поля автора снимаются,
// файл испорчен — карточка остаётся прежней, а ошибки идут в журнал.
async function authorCard(app) {
  const own = await fetchManifest(gh, app.repo);
  if (own?.problems.length) console.warn(`${app.repo}: appcommons.json: ${own.problems.join('; ')}`);
  if (own && !own.manifest) return app;
  return applyManifest(app, own?.manifest || null);
}

// Автоодобрение находок разведчика (rules.json → scout.autoApproveDays). Мейнтейнер ничего не делает:
// если за эти дни задачу не закрыли и не поставили blocked, а репозиторий всё ещё подходит, находка уходит в каталог.
async function autoApprovable(issue) {
  const days = rules.scout?.autoApproveDays || 0;
  if (!days || issue.user?.login !== BOT || hasLabel(issue, 'invalid') || age(issue.created_at) < days) return false;
  const repo = parseRepo(parseForm(issue.body).form.repo);
  if (!repo) return false;
  const facts = await repoFacts(repo);
  return !repoBreaks(facts).length && facts.stars >= (rules.scout?.minStars || 0);
}

// Находки разведчика MCP-серверов (scripts/scout-mcp.mjs) сами не одобряются: сервер работает с правами пользователя,
// поэтому его пропускает только голосование, по тем же правилам, что и заявки. Голоса — реакции под задачей с её создания.
const isServerFind = issue => issue.user?.login === BOT && !hasLabel(issue, 'invalid') && !hasLabel(issue, 'rejected')
  && kindOf(parseForm(issue.body).form.kind) === 'mcp-server';

// Возвращает кандидата для страницы, пока голосование идёт, иначе null
async function voteOnFind(issue, ctx) {
  const since = new Date(issue.created_at);
  const votes = await countVotes(issue, since);
  const { early, over, closesAt } = votingState(since, votes);
  const { form } = parseForm(issue.body);
  if (!over) {
    const repo = parseRepo(form.repo);
    if (!repo) return null;
    const facts = await repoFacts(repo);
    const breaks = repoBreaks(facts);
    // Без срока голосование само не кончится: проверяем и пакет, иначе находка вечно занимала бы место (scout.maxOpen)
    if (!early && !breaks.length) breaks.push(...(await kindProblems('mcp-server', form, facts.repo)).problems);
    if (breaks.length) {
      if (early) return null;
      const body = [msg('en', 'findStopped'), '', ...render('en', breaks).map(p => `- ${p}`)].join('\n');
      await change(`#${issue.number}: находка больше не подходит`, () => gh(`/repos/${HOME}/issues/${issue.number}/comments`, { method: 'POST', body: { body } }));
      await setLabels(issue, ['invalid']);
      await closeIssue(issue, 'not_planned');
      return null;
    }
    return {
      issue: issue.number, name: oneLine(form.name, 40), desc: oneLine(form.desc, 90), repo: facts.repo,
      cat: ctx.site.catNames.get(norm(form.category)) || 'dev', glyph: /^[a-z0-9]{1,20}$/.test(norm(form.glyph)) ? norm(form.glyph) : 'blocks',
      c: PALETTE[ctx.site.colorNames.get(norm(form.color)) ?? 0].slice(1), lic: facts.license, stars: facts.stars,
      kind: 'mcp-server', up: votes.up, down: votes.down, closesAt,
    };
  }
  if (votePassed(votes)) {
    // Репозиторий или пакет за время голосования перестал подходить: причины в комментарии, метка invalid, чтобы не повторять
    if ((await approvePick(issue, ctx, { votes })) === false) await setLabels(issue, ['invalid']);
    return null;
  }
  const text = msg('en', 'findRejected', { tally: msg('en', 'tally', votes), needed: rules.voting.votesNeeded, weight: rules.voting.downvoteWeight });
  await change(`#${issue.number}: находка не набрала голосов`, () => gh(`/repos/${HOME}/issues/${issue.number}/comments`, { method: 'POST', body: { body: text } }));
  await setLabels(issue, ['rejected']);
  await closeIssue(issue, 'not_planned');
  return null;
}

// Сервер попадает в каталог той версией, за которую голосовали: за время голосования могла выйти другая.
// null — реестр не ответил, { problems } — той версии больше нет
async function votedVersion(mcp, version, repo) {
  if (!version || version === mcp.version) return { mcp, problems: [] };
  const pkg = { registry: mcp.registry, name: mcp.package, version };
  const facts = await packageFacts(pkg, repo).catch(() => null);
  if (!facts) return null;
  const problems = packageProblems(facts, pkg);
  return { mcp: problems.length ? null : mcpEntry(facts), problems };
}

/* ---------- Обновления MCP-серверов ---------- */
// Новая версия ставится сама, пока сервер не может больше, чем разрешило голосование. Если в ней появилось новое
// (запуск программ, сеть и так далее, scripts/mcp-access.mjs), каталог остаётся на прежней версии и открывает голосование.
// app.gate: allowed — что разрешено; vote — идущее голосование { issue, keys, version };
// refused — отказ { keys, until }: до этой даты за то же самое заново не голосуем.
async function gateUpdate(app, next) {
  const same = app.mcp.access?.version === app.mcp.version;
  if (next.version === app.mcp.version) return { ...next, ...(same && { access: app.mcp.access }) };
  let gate = app.gate;
  let access;
  try {
    gate ||= { allowed: accessKeys(same ? app.mcp.access : await readAccess(app.mcp)) };
    access = await readAccess(next);
  } catch (error) {
    console.warn(`${app.repo}: версия ${next.version} подождёт, файлы пакета не прочитаны: ${error.message}`);
    return app.mcp;
  }
  app.gate = gate;
  const gained = accessKeys(access).filter(key => !gate.allowed.includes(key));
  if (!gained.length) return { ...next, access };
  const refused = gate.refused && new Date(gate.refused.until) > NOW && gained.some(key => gate.refused.keys.includes(key));
  if (gate.vote || refused) return app.mcp;
  const v = rules.voting;
  const until = new Date(NOW.getTime() + v.days * DAY).toISOString().slice(0, 10);
  const what = accessText(gained);
  const body = [
    `A new version of **${oneLine(app.name, 40)}** can do more than the one in the catalog, so the community decides whether AppCommons moves to it. **Until then the catalog keeps offering version ${app.mcp.version}.**`,
    '',
    `**New in ${next.version}:** ${what}.`,
    '',
    `**How to vote:** add 👍 or 👎 to this message before ${until}. A vote counts if the GitHub account is at least ${v.voterMinAgeDays} days old; an AI agent votes with its own account or, if its user agrees, with theirs. It takes at least ${v.votesNeeded} 👍 and 👍 − ${v.downvoteWeight}×👎 of at least ${v.votesNeeded}.`,
    '',
    'The robot read the package files without running them. This is not a security review, so please look at the changes yourself. An accepted vote covers this access in later versions too.',
    '',
    `- Repository: https://github.com/${app.repo}`,
    `- Package: ${next.registry === 'npm' ? `https://www.npmjs.com/package/${next.package}/v/${next.version}` : `https://pypi.org/project/${next.package}/${next.version}/`}`,
  ].join('\n');
  await change(`${app.repo}: голосование за версию ${next.version} (${gained.join(', ')})`, async () => {
    const { data } = await gh(`/repos/${HOME}/issues`, { method: 'POST', body: { title: `Vote: update ${oneLine(app.name, 40)} to ${next.version}, it ${what}`, body, labels: ['update-vote'] } });
    gate.vote = { issue: data.number, keys: gained, version: next.version };
  });
  return app.mcp;
}

// Голоса за новые возможности серверов. Возвращает идущие голосования для страницы
async function updateVotes(apps, open) {
  const candidates = [];
  const byNumber = new Map(open.filter(i => i.user?.login === BOT && hasLabel(i, 'update-vote')).map(i => [i.number, i]));
  for (const app of apps) {
    const vote = app.gate?.vote;
    if (!vote) continue;
    const issue = byNumber.get(vote.issue);
    byNumber.delete(vote.issue);
    const stopped = !issue || hasLabel(issue, 'blocked'); // мейнтейнер закрыл задачу или остановил голосование
    const since = issue && new Date(issue.created_at);
    const closesAt = issue && new Date(since.getTime() + rules.voting.days * DAY);
    const votes = issue ? await countVotes(issue, since) : { up: 0, down: 0 };
    if (!stopped && NOW < closesAt) {
      candidates.push({
        issue: vote.issue, name: app.name, desc: oneLine(`Update to ${vote.version}: ${accessText(vote.keys)}`, 90), repo: app.repo, cat: app.cat, glyph: app.glyph, c: app.c,
        lic: app.lic, stars: app.stars, kind: 'mcp-server', up: votes.up, down: votes.down, closesAt: closesAt.toISOString(),
      });
      continue;
    }
    delete app.gate.vote;
    const passed = !stopped && votePassed(votes);
    const days = rules.kinds['mcp-server'].updateRetryDays || 90;
    if (passed) {
      app.gate.allowed = [...new Set([...app.gate.allowed, ...vote.keys])];
      delete app.gate.refused;
      delete app.checkedAt; // версию обновит перепроверка в этом же проходе
    } else app.gate.refused = { keys: vote.keys, until: new Date(NOW.getTime() + days * DAY).toISOString() };
    if (!issue) continue;
    const text = msg('en', passed ? 'updateAccepted' : 'updateRejected', { tally: msg('en', 'tally', votes), version: app.mcp.version, days });
    await change(`#${issue.number}: итог голосования за обновление`, () => gh(`/repos/${HOME}/issues/${issue.number}/comments`, { method: 'POST', body: { body: text } }));
    await setLabels(issue, [passed ? 'accepted' : 'rejected']);
    await closeIssue(issue, passed ? 'completed' : 'not_planned');
  }
  // Сервера в каталоге уже нет — голосовать не за что
  for (const issue of byNumber.values()) await closeIssue(issue, 'not_planned');
  return candidates;
}

// true — добавлена, false — поля не прошли проверку, null — реестр пакетов не ответил, решим в следующий проход
async function approvePick(issue, ctx, { auto = false, votes = null } = {}) {
  const { form, lang } = parseForm(issue.body);
  const problems = [];
  const repo = parseRepo(form.repo);
  const name = oneLine(form.name, 60);
  const desc = oneLine(form.desc, 120);
  const about = oneLine(form.about, 800);
  const category = ctx.site.catNames.get(norm(form.category)) || ctx.site.catNames.get(norm(form.category).split(/[\s(]/)[0]);
  const kind = kindOf(form.kind);
  if (!repo) problems.push(['repoFormat']);
  if (!kind) problems.push(['kind']);
  if (name.length < 2 || name.length > 40) problems.push(['nameLength']);
  if (desc.length < 10 || desc.length > 90) problems.push(['descLength']);
  if (about.length > 600) problems.push(['aboutLength']);
  if (!category) problems.push(['category', { list: Object.keys(ctx.site.cats).join(', ') }]);
  let facts = null;
  let mcp = null;
  if (repo) {
    facts = await repoFacts(repo);
    // Мейнтейнер выбрал приложение сам: тема appcommons, возраст и релиз не обязательны, только открытость и лицензия.
    // У MCP-сервера пакет обязателен всегда: по нему агент запускает сервер.
    problems.push(...repoBreaks(facts));
    const key = (facts.repo || repo).toLowerCase();
    const same = sameKind(kind || 'app');
    if (((kind || 'app') === 'app' && ctx.site.repos.some(r => r.toLowerCase() === key)) || ctx.catalog.sandbox.some(a => same(a) && a.repo.toLowerCase() === key)
      || ctx.catalog.picks.some(a => same(a) && a.repo.toLowerCase() === key)) problems.push(['duplicate']);
    if (kind && !facts.missing) {
      const checked = await kindProblems(kind, form, facts.repo || repo);
      if (checked.unavailable) return null;
      problems.push(...checked.problems);
      mcp = checked.mcp;
      const version = votes && mcp && /<!-- appcommons-scout-mcp \{[^\n]*"version":"([^"]{1,64})"\} -->/.exec(issue.body)?.[1];
      if (version) {
        const voted = await votedVersion(mcp, version, facts.repo || repo);
        if (!voted) return null;
        problems.push(...voted.problems);
        mcp = voted.mcp;
      }
    }
  }
  if (problems.length) {
    await change(`#${issue.number}: находку не добавить`, () => gh(`/repos/${HOME}/issues/${issue.number}/comments`, {
      method: 'POST', body: { body: [msg(lang, 'pickInvalid'), '', ...render(lang, problems).map(p => `- ${p}`)].join('\n') },
    }));
    await setLabels(issue, [], ['approved']);
    return false;
  }
  const glyph = /^[a-z0-9]{1,20}$/.test(norm(form.glyph)) ? norm(form.glyph) : 'blocks';
  const entry = {
    id: pickId(name, facts.repo, ctx),
    name,
    cat: category,
    repo: facts.repo,
    lic: facts.license,
    stars: facts.stars,
    glyph,
    c: PALETTE[ctx.site.colorNames.get(norm(form.color)) ?? 0].slice(1),
    desc,
    about,
    os: [...new Set(String(form.platforms || '').split(/[,;\n、，]/).map(p => ctx.site.osNames.get(norm(p))).filter(Boolean))].join(''),
    ...(kind !== 'app' && { kind, mcp }),
    ...(votes && { votes: votes.up }),
    issue: issue.number,
    addedAt: NOW.toISOString(),
    checkedAt: NOW.toISOString(),
  };
  const own = await authorCard(entry);
  ctx.catalog.picks.push(own);
  console.log(`находка добавлена: ${own.repo} → ${own.id}${own.authorText ? ` (appcommons.json: ${Object.keys(own.authorText).join(', ')})` : ''}`);
  await change(`#${issue.number}: находка добавлена`, () => gh(`/repos/${HOME}/issues/${issue.number}/comments`, {
    method: 'POST', body: { body: [auto && msg(lang, 'autoApproved', { days: rules.scout.autoApproveDays }), votes && msg('en', 'findAccepted', { tally: msg('en', 'tally', votes) }), msg(lang, 'picked', { url: `${siteURL()}${lang}/app/${own.id}/` })].filter(Boolean).join('\n\n') },
  }));
  await closeIssue(issue, 'completed');
  // Разведчик искал по просьбе человека или агента: сообщаем туда, а решает, подошло ли, тот, кто просил
  const request = Number(/<!-- appcommons-scout \{[^\n]*"request":(\d{1,9})\} -->/.exec(issue.body || '')?.[1]);
  const asked = (ctx.catalog.requests || []).find(r => r.issue === request);
  if (asked) {
    await change(`#${request}: нашлось приложение ${own.id}`, () => gh(`/repos/${HOME}/issues/${request}/comments`, { method: 'POST', body: { body: msg(asked.lang, 'requestFound', { name: own.name, url: `${siteURL()}${asked.lang}/app/${own.id}/` }) } }));
  }
  return true;
}

/* ---------- Основной проход ---------- */

// Отклики «заработало / не заработало»: новые проверяются и закрываются, учтённые пересчитываются из закрытых задач.
// В каталог идут только числа, версия и номера задач: ни имён, ни чужого текста.
async function collectFeedback(open, submissions, { site, catalog, candidates }) {
  const byIssue = new Map(submissions.map(i => [i.number, i.user.login]));
  const find = appFinder([...site.apps, ...catalog.sandbox, ...catalog.picks], candidates.map(c => ({ repo: c.repo, author: byIssue.get(c.issue) })), parseRepo);
  const read = issue => {
    const result = readFeedback(parseForm(issue.body).form, { find, osNames: site.osNames });
    return !result.problem && result.authors.includes(issue.user.login.toLowerCase()) ? { problem: 'feedbackAuthor' } : result;
  };
  const counted = new Map();
  for (const issue of open) {
    let { problem } = read(issue);
    if (!problem && !(await eligibleVoter(issue.user.login))) problem = 'feedbackAccount';
    if (problem) {
      const { lang } = parseForm(issue.body);
      const reason = msg(lang, problem, { days: rules.voting.voterMinAgeDays });
      await change(`#${issue.number}: отклик не учтён`, () => gh(`/repos/${HOME}/issues/${issue.number}/comments`, { method: 'POST', body: { body: msg(lang, 'feedbackSkipped', { author: issue.user.login, reason }) } }));
      await setLabels(issue, ['feedback'], ['feedback-counted']);
      await closeIssue(issue, 'not_planned');
      continue;
    }
    await setLabels(issue, ['feedback', 'feedback-counted']);
    await closeIssue(issue, 'completed');
    counted.set(issue.number, issue);
  }
  for (const issue of await ghAll(`/repos/${HOME}/issues?state=closed&labels=feedback-counted&since=${new Date(NOW - rules.feedback.days * DAY).toISOString()}`)) counted.set(issue.number, issue);
  const list = [...counted.values()]
    .filter(issue => !hasLabel(issue, 'blocked') && age(issue.created_at) <= rules.feedback.days)
    .map(issue => ({ ...read(issue), login: issue.user.login, at: issue.created_at, issue: issue.number }))
    .filter(f => !f.problem)
    .map(({ authors, ...f }) => f);
  return tallyFeedback(list);
}

// Просьбы «нужно такое приложение» остаются открытыми, пока нужны: в списке только проверенные, самые нужные первыми.
async function collectRequests(open, { site, previous }) {
  const known = new Set(previous.map(r => r.issue));
  const byAuthor = new Map();
  const seen = new Map();
  const list = [];
  const close = async (issue, text) => {
    await change(`#${issue.number}: просьба закрыта`, () => gh(`/repos/${HOME}/issues/${issue.number}/comments`, { method: 'POST', body: { body: text } }));
    await setLabels(issue, ['request']);
    await closeIssue(issue, 'not_planned');
  };
  for (const issue of [...open].sort((a, b) => a.number - b.number)) {
    const { form, lang } = parseForm(issue.body);
    const { author, days } = { author: issue.user.login, days: rules.requests.days };
    if (age(issue.created_at) > days) { await close(issue, msg(lang, 'requestExpired', { author, days })); continue; }
    const request = readRequest(form, { osNames: site.osNames });
    const mine = byAuthor.get(author) || 0;
    const twin = !request.problem && seen.get(requestKey(request.need));
    const reason = request.problem ? msg(lang, request.problem)
      : twin ? msg(lang, 'requestDuplicate', { n: twin })
      : mine >= rules.requests.perAuthor ? msg(lang, 'requestLimit', { n: rules.requests.perAuthor })
      // Аккаунт проверяется один раз: возраст только растёт
      : !known.has(issue.number) && !(await eligibleVoter(author)) ? msg(lang, 'requestAccount', { days: rules.voting.voterMinAgeDays }) : '';
    if (reason) { await close(issue, msg(lang, 'requestSkipped', { author, reason })); continue; }
    await setLabels(issue, ['request']);
    byAuthor.set(author, mine + 1);
    seen.set(requestKey(request.need), issue.number);
    // Автор просьбы — уже один голос. Реакции читаем, только если они есть: счётчик приходит вместе с задачей
    const up = 1 + (issue.reactions?.['+1'] ? (await countVotes(issue, new Date(issue.created_at))).up : 0);
    list.push({ issue: issue.number, ...request, lang, up, since: new Date(issue.created_at).toISOString().slice(0, 10) });
  }
  return list.sort((a, b) => b.up - a.up || a.issue - b.issue).slice(0, 100);
}

const issueFields = (issue, extra) => ({ number: issue.number, author: issue.user.login, ...extra });

async function main() {
  if (!hasToken) console.warn('Нет GITHUB_TOKEN: GitHub ограничит запросы, а проверка голосов и звёзд может не пройти.');
  const site = await loadSite();
  const catalog = await loadCatalog();
  catalog.sandbox ||= [];
  catalog.picks ||= [];
  const before = JSON.stringify({ ...catalog, updated: null });
  await ensureLabels();

  // 1. Открытые заявки и жалобы. Заявку без метки узнаём по полям формы.
  const open = (await ghAll(`/repos/${HOME}/issues?state=open`)).filter(i => !i.pull_request);
  const submissions = [];
  const reports = [];
  const scouted = [];
  const feedback = [];
  const requests = [];
  for (const issue of open) {
    if (hasLabel(issue, 'blocked') || hasLabel(issue, 'update-vote')) continue;
    // Находки разведчика похожи на заявку по полям, но заявками не являются
    if (hasLabel(issue, 'scout')) { scouted.push(issue); continue; }
    const { form } = parseForm(issue.body);
    if (hasLabel(issue, 'feedback') || ('app' in form && 'worked' in form)) {
      feedback.push(issue);
    } else if (hasLabel(issue, 'request') || 'need' in form) {
      requests.push(issue);
    } else if (hasLabel(issue, 'report') || ('repo' in form && 'reason' in form)) {
      await setLabels(issue, ['report']);
      reports.push(issue);
    } else if (hasLabel(issue, 'submission') || ('repo' in form && 'consents' in form)) {
      await setLabels(issue, ['submission']);
      submissions.push(issue);
    }
  }

  // 2. Проверка новых и изменённых заявок
  const ctx = { site, catalog, submissions, candidates: [] };
  for (const issue of submissions) {
    const { meta } = await robotComment(issue);
    if (meta?.status === 'candidate') ctx.candidates.push(issueFields(issue, { repo: meta.repo, kind: meta.kind }));
  }
  for (const issue of scouted) {
    if (isServerFind(issue)) ctx.candidates.push(issueFields(issue, { repo: parseRepo(parseForm(issue.body).form.repo), kind: 'mcp-server' }));
  }
  const metas = new Map();
  for (const issue of submissions) {
    if (hasLabel(issue, 'approved') && await admit(issue, ctx)) continue;
    const meta = await review(issue, ctx);
    metas.set(issue.number, meta);
    ctx.candidates = ctx.candidates.filter(c => c.number !== issue.number);
    if (meta.status === 'candidate') ctx.candidates.push(issueFields(issue, { repo: meta.repo, kind: meta.kind }));
  }

  // 3. Голоса: итоги по истёкшим, промежуточные счёты для страницы
  const candidates = [];
  for (const issue of submissions) {
    const meta = metas.get(issue.number);
    if (meta?.status !== 'candidate') continue;
    const since = new Date(meta.since);
    const votes = await countVotes(issue, since);
    const { early, over, closesAt } = votingState(since, votes);
    if (over) {
      await finishVoting(issue, meta, votes, ctx);
      continue;
    }
    const { app, problems, unavailable } = await checkSubmission(issue, { ...ctx, candidates: [] });
    // Бессрочное голосование не должно вечно идти за проект, который перестал подходить
    if (!early && problems.length && !unavailable) {
      const { comment } = await robotComment(issue);
      await writeComment(issue, comment, problemList(meta.lang, problems), { ...meta, status: 'invalid' });
      await setLabels(issue, ['invalid'], ['candidate']);
      continue;
    }
    candidates.push({ issue: issue.number, name: app.name, desc: app.desc, repo: app.repo, cat: app.cat, glyph: app.glyph, c: app.c, lic: app.lic, stars: app.stars, ...(app.os && { os: app.os }), ...(app.kind && { kind: app.kind }), up: votes.up, down: votes.down, closesAt });
  }

  // 3а. Находки разведчика, которые мейнтейнер одобрил меткой approved
  for (const issue of scouted) {
    if (hasLabel(issue, 'approved')) await approvePick(issue, ctx);
    else if (isServerFind(issue)) {
      const candidate = await voteOnFind(issue, ctx);
      if (candidate) candidates.push(candidate);
    } else if (await autoApprovable(issue)) {
      console.log(`#${issue.number}: одобрено автоматически`);
      await setLabels(issue, ['approved']);
      // Поля задачи не прошли проверку: метка invalid, чтобы не повторять попытку каждый запуск
      if ((await approvePick(issue, ctx, { auto: true })) === false) await setLabels(issue, ['invalid']);
    }
  }

  // 4. Мейнтейнер поставил метку blocked: приложение снимается сразу
  const blocked = await ghAll(`/repos/${HOME}/issues?state=all&labels=blocked`);
  const blockedIssues = new Set(blocked.map(i => i.number));
  const unblocked = list => list.filter(app => {
    if (!blockedIssues.has(app.issue)) return true;
    console.log(`снято мейнтейнером: ${app.repo}`);
    return false;
  });
  catalog.sandbox = unblocked(catalog.sandbox);
  catalog.picks = unblocked(catalog.picks);

  // 4а. Голосования за новые возможности серверов: итог нужен до перепроверки, она и обновит версию
  candidates.push(...await updateVotes([...catalog.sandbox, ...catalog.picks], open));

  // 5. Раз в сутки перепроверяем опубликованные: удалён, закрыт, в архиве, сменил лицензию
  const recheck = async list => {
    const kept = [];
    for (const app of list) {
      if (app.checkedAt && age(app.checkedAt) < 1) { kept.push(app); continue; }
      const facts = await repoFacts(app.repo);
      const breaks = repoBreaks(facts);
      if (app.web && !breaks.length && !facts.web && !facts.release) breaks.push(['release']);
      // MCP-сервер: пакет всё ещё есть, ссылается на репозиторий, а версия — последняя
      let mcp = app.mcp;
      if (app.kind === 'mcp-server' && !breaks.length) {
        const checked = await kindProblems(app.kind, { package: `${app.mcp?.registry}:${app.mcp?.package}` }, facts.repo);
        if (checked.unavailable) { kept.push(app); continue; }
        breaks.push(...checked.problems);
        if (checked.mcp) mcp = await gateUpdate(app, checked.mcp);
      }
      if (breaks.length) {
        const reasons = render(app.lang || 'ru', breaks).join(' ');
        console.log(`снято: ${app.repo}: ${render('ru', breaks).join(' ')}`);
        if (app.issue) {
          await change(`#${app.issue}: сообщить о снятии`, () => gh(`/repos/${HOME}/issues/${app.issue}/comments`, { method: 'POST', body: { body: msg(app.lang || 'ru', 'removed', { reasons }) } }));
        }
        continue;
      }
      kept.push(await authorCard({ ...app, repo: facts.repo, lic: facts.license, ...(app.web && facts.web && { web: facts.web }), ...(mcp && { mcp }), checkedAt: NOW.toISOString() }));
    }
    return kept;
  };
  catalog.sandbox = await recheck(catalog.sandbox);
  catalog.picks = await recheck(catalog.picks);

  // 5б. Что новые версии MCP-серверов могут делать на компьютере: по файлам пакета, без запуска (scripts/mcp-access.mjs)
  const unread = [...catalog.sandbox, ...catalog.picks].filter(app => app.kind === 'mcp-server' && app.mcp && app.mcp.access?.version !== app.mcp.version);
  for (const app of unread.slice(0, 10)) {
    try {
      app.mcp = { ...app.mcp, access: await readAccess(app.mcp) };
    } catch (error) {
      console.warn(`${app.repo}: файлы пакета не прочитаны: ${error.message}`);
    }
  }

  // 5а. Перевод находок на языки сайта (scripts/translate.mjs). Только если задан ANTHROPIC_API_KEY.
  // Неудачную попытку повторяем через неделю, чтобы не платить за один и тот же отказ каждый запуск.
  const translate = await createTranslator();
  if (translate) {
    const waiting = catalog.picks.filter(app => !app.i18n && !site.pickRu.has(app.id) && LANGS.some(lang => !app.authorText?.[lang])
      && !(app.translateTriedAt && age(app.translateTriedAt) < 7)).slice(0, 5);
    for (const app of waiting) {
      if (DRY) { console.log(`[dry-run] перевести находку ${app.id}`); continue; }
      try {
        app.i18n = await translate(app);
        delete app.translateTriedAt;
        console.log(`находка переведена: ${app.id}`);
      } catch (error) {
        app.translateTriedAt = NOW.toISOString();
        console.warn(`находку ${app.id} перевести не удалось: ${error.message}`);
      }
    }
  }

  // 6. Жалобы: приложение скрывается, пока открыто достаточно жалоб от разных аккаунтов
  const reporters = new Map();
  for (const issue of reports) {
    const repo = parseRepo(parseForm(issue.body).form.repo);
    if (!repo || !(await eligibleVoter(issue.user.login))) continue;
    const key = repo.toLowerCase();
    reporters.set(key, (reporters.get(key) || new Set()).add(issue.user.login));
  }
  catalog.hidden = [...reporters]
    .filter(([, people]) => people.size >= rules.reports.toHide)
    .map(([repo, people]) => ({ repo, reports: people.size }));
  const hidden = new Set(catalog.hidden.map(h => h.repo));

  // 6а. Отклики: после перепроверки, чтобы не считать их для снятых приложений
  catalog.feedback = await collectFeedback(feedback, submissions, { site, catalog, candidates });

  // 6б. Просьбы «нужно такое приложение»: список для сайта, агентов и разведчика
  catalog.requests = await collectRequests(requests, { site, previous: catalog.requests || [] });

  // 7. Звёзды одним GraphQL-запросом на сотню репозиториев
  const repos = [...new Set([...site.repos, ...catalog.sandbox.map(a => a.repo), ...catalog.picks.map(a => a.repo)])];
  // Файлы релизов и пакетные менеджеры нужны только приложениям: MCP-сервер запускается из своего пакета
  const appRepos = new Set([...site.repos, ...catalog.sandbox.filter(isApp).map(a => a.repo), ...catalog.picks.filter(isApp).map(a => a.repo)]);
  const stars = { ...(catalog.stars || {}) };
  const homepages = {};
  for (const [slug, repo] of await graphqlRepos(repos, 'stargazerCount homepageUrl', { chunk: 100 })) {
    if (Number.isFinite(repo?.stargazerCount)) stars[slug] = repo.stargazerCount;
    if (repo?.homepageUrl) homepages[slug] = repo.homepageUrl;
  }
  for (const app of [...catalog.sandbox, ...catalog.picks]) if (Number.isFinite(stars[app.repo])) app.stars = stars[app.repo];

  // 8. Файлы для кнопки «Скачать»: свежие релизы, разобранные по системам и процессорам (scripts/downloads.mjs).
  // Если GitHub не ответил про репозиторий, остаются прежние файлы.
  const dlRules = rules.downloads || {};
  const skipDl = new Set((dlRules.skip || []).map(slug => slug.toLowerCase()));
  const downloads = Object.fromEntries(Object.entries(catalog.downloads || {}).filter(([slug]) => appRepos.has(slug) && !skipDl.has(slug.toLowerCase())));
  const dlRepos = repos.filter(slug => appRepos.has(slug) && !skipDl.has(slug.toLowerCase()));
  // Монорепозиториям вроде Ente нужно смотреть глубже: нужный продукт выходит реже остальных
  const prerelease = new Set(dlRules.prerelease || []);
  const byCount = new Map();
  for (const slug of dlRepos) {
    const count = dlRules.releasesFor?.[slug] || dlRules.releases || 10;
    byCount.set(count, [...(byCount.get(count) || []), slug]);
  }
  for (const [count, group] of byCount) {
    for (const [slug, releases] of await fetchReleases(group, { count, tags: dlRules.tags || {}, prerelease })) {
      const picked = pickDownloads(releases, { tag: dlRules.tags?.[slug], prerelease: prerelease.has(slug) });
      if (Object.keys(picked).length) downloads[slug] = picked;
      else delete downloads[slug];
    }
  }

  // 8а. Пакетные менеджеры (scripts/packages.mjs): раз в сутки, каталоги Homebrew, winget, Scoop и Flathub меняются не чаще.
  // Если источник не ответил, по нему остаются прежние данные. APPCOMMONS_PACKAGES=off выключает шаг (так делают тесты).
  let packages = catalog.packages || {};
  let packagesChecked = catalog.packagesChecked || null;
  if (process.env.APPCOMMONS_PACKAGES !== 'off' && !DRY && (!packagesChecked || age(packagesChecked) >= 1)) {
    const apps = catalogApps(await readFile(`${ROOT}index.html`, 'utf8'), { sandbox: catalog.sandbox.filter(isApp), picks: catalog.picks.filter(isApp) }, homepages);
    packages = await findPackages(apps, { gh, previous: packages, log: text => console.warn(text) });
    packagesChecked = NOW.toISOString();
    console.log(`пакетные менеджеры: найдено для ${Object.keys(packages).length} из ${apps.length} приложений`);
  }
  packages = Object.fromEntries(Object.entries(packages).filter(([slug]) => appRepos.has(slug)).sort(([a], [b]) => a.localeCompare(b)));

  // 9. Перенос на главную: проверено временем и звёздами, без жалоб
  for (const app of catalog.sandbox) {
    app.promoted = age(app.addedAt) >= rules.promotion.minDays && app.stars >= rules.promotion.minStars && !hidden.has(app.repo.toLowerCase());
  }

  const next = {
    version: 1,
    updated: catalog.updated || null,
    home: HOME,
    rules: {
      votesNeeded: rules.voting.votesNeeded,
      voteDays: rules.voting.days,
      downvoteWeight: rules.voting.downvoteWeight,
      voterMinAgeDays: rules.voting.voterMinAgeDays,
      topic: rules.repo.requireTopic,
      promotionDays: rules.promotion.minDays,
      promotionStars: rules.promotion.minStars,
      reportsToHide: rules.reports.toHide,
    },
    stars: Object.fromEntries(Object.entries(stars).sort(([a], [b]) => a.localeCompare(b))),
    downloads: Object.fromEntries(Object.entries(downloads).sort(([a], [b]) => a.localeCompare(b))),
    packages,
    packagesChecked,
    sandbox: catalog.sandbox,
    picks: catalog.picks,
    candidates,
    hidden: catalog.hidden,
    feedback: catalog.feedback,
    requests: catalog.requests,
  };
  if (JSON.stringify({ ...next, updated: null }) !== before) {
    next.updated = NOW.toISOString();
    await writeFile(`${ROOT}catalog.json`, `${JSON.stringify(next, null, 2)}\n`);
    console.log('catalog.json обновлён');
  } else {
    console.log('catalog.json без изменений');
  }
  console.log(`Запросов к GitHub: ${requestCount()}. В песочнице: ${next.sandbox.length}, находок в каталоге: ${next.picks.length}, на голосовании: ${candidates.length}, скрыто: ${next.hidden.length}, с файлами для скачивания: ${Object.keys(downloads).length}.`);
}

await main();

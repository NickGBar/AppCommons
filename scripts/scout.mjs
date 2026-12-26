// Робот-разведчик AppCommons. Раз в неделю ищет на GitHub бесплатные приложения с открытым кодом,
// которых ещё нет в каталоге, и заводит на каждое задачу с меткой scout. В задаче уже заполнены поля
// карточки: название, категория, описание, платформы. Мейнтейнер проверяет их, правит прямо в описании задачи
// и ставит метку approved, после чего робот (scripts/robot.mjs) добавляет приложение в каталог. Если мейнтейнер
// ничего не сделал за rules.json → scout.autoApproveDays дней, робот одобряет находку сам.
// Задача, закрытая без approved, значит «не подходит»: разведчик больше это приложение не предложит.
// Если в репозитории есть appcommons.json (scripts/manifest.mjs), поля карточки берутся из него, а не угадываются.
//
// Что ищем (rules.json → scout): репозитории с темами из списка, не меньше minStars звёзд, с релизом
// не старше releaseWithinDays дней и с открытой лицензией из rules.json → repo.licenses. У приложения должны быть
// готовые файлы для скачивания: их находит тот же разбор релизов, что и кнопка «Скачать» (scripts/downloads.mjs).
//
//   node scripts/scout.mjs             найти и завести задачи
//   node scripts/scout.mjs --dry-run   только показать находки, в GitHub ничего не пишется

import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { fetchReleases, pickDownloads, releaseOrder } from './downloads.mjs';
import { FORM_LABELS } from './robot-i18n.mjs';
import { gh, ghAll, hasToken, requestCount } from './github.mjs';
import { MANIFEST_FILE, fetchManifest } from './manifest.mjs';
import { CAT_GLYPH, colorFor, guessCategory, oneLine, prettyName } from './scout-text.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const HOME = process.env.GITHUB_REPOSITORY || 'NickGBar/AppCommons';
const DRY = process.argv.includes('--dry-run');
const NOW = process.env.ROBOT_NOW ? new Date(process.env.ROBOT_NOW) : new Date(); // ROBOT_NOW нужен только тестам
const DAY = 24 * 3600 * 1000;
const MARK = 'appcommons-scout';
// Метка до переименования VibeMarket → AppCommons: по ней узнаются старые находки
const OLD_MARK = 'vibemarket-scout';

const rules = JSON.parse(await readFile(`${ROOT}rules.json`, 'utf8'));
const scout = {
  perRun: 5, minStars: 1000, releaseWithinDays: 365, checkLimit: 40, topics: ['desktop-app'], skip: [],
  ...rules.scout,
};

const OS_LABEL = { mac: 'macOS', win: 'Windows', linux: 'Linux', android: 'Android' };
const OS_CODE_LABEL = { m: 'macOS', w: 'Windows', l: 'Linux', a: 'Android', i: 'iOS', b: 'Web' };
// Не приложения: списки, шаблоны, библиотеки и фреймворки
const NOT_APP = /\b(awesome|boilerplate|template|starter|sdk|library|framework|bindings?|plugin for)\b/i;

const fmtDate = date => new Date(date).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });

async function change(description, action) {
  if (DRY) { console.log(`[dry-run] ${description}`); return null; }
  console.log(description);
  return action();
}

// Что уже есть: каталог, песочница, находки, голосование и все задачи разведчика, открытые и закрытые
async function knownRepos() {
  const html = await readFile(`${ROOT}index.html`, 'utf8');
  const catalog = JSON.parse(await readFile(`${ROOT}catalog.json`, 'utf8').catch(() => '{}'));
  const known = new Set([
    ...[...html.matchAll(/repo: '([^']+)', stars: \d+, lic:/g)].map(m => m[1]),
    ...(catalog.sandbox || []).map(a => a.repo),
    ...(catalog.picks || []).map(a => a.repo),
    ...(catalog.candidates || []).map(a => a.repo),
    ...scout.skip,
  ].map(r => String(r).toLowerCase()));
  for (const issue of await ghAll(`/repos/${HOME}/issues?state=all&labels=scout`)) {
    const marked = new RegExp(`<!-- (?:${MARK}|${OLD_MARK}) (\\{.*?\\}) -->`).exec(issue.body || '')?.[1];
    try { if (marked) known.add(String(JSON.parse(marked).repo).toLowerCase()); } catch { /* испорченная метка */ }
    const field = new RegExp(`### ${FORM_LABELS.ru.repo}\\s+([^\\s]+)`).exec(issue.body || '')?.[1];
    if (field) known.add(field.replace(/^https?:\/\/github\.com\//, '').toLowerCase());
  }
  return known;
}

async function search(known) {
  const found = new Map();
  for (const topic of scout.topics) {
    const q = `topic:${topic} stars:>=${scout.minStars} archived:false fork:false is:public`;
    const { data } = await gh(`/search/repositories?q=${encodeURIComponent(q)}&sort=stars&order=desc&per_page=50`, { allow: [403, 422] });
    for (const repo of data?.items || []) {
      const slug = repo.full_name;
      if (found.has(slug) || known.has(slug.toLowerCase())) continue;
      if (repo.archived || repo.fork || !repo.description || NOT_APP.test(repo.description)) continue;
      if (!rules.repo.licenses.includes(repo.license?.spdx_id)) continue;
      found.set(slug, repo);
    }
  }
  return [...found.values()].sort((a, b) => b.stargazers_count - a.stargazers_count);
}

// Свежий релиз с готовыми файлами: иначе кнопке «Скачать» нечего отдать
async function withFiles(repos) {
  const list = repos.slice(0, scout.checkLimit);
  const releases = await fetchReleases(list.map(r => r.full_name), { count: 5 });
  const out = [];
  for (const repo of list) {
    const rel = releases.get(repo.full_name);
    const latest = releaseOrder(rel)[0];
    if (!latest || (NOW - new Date(latest.publishedAt)) / DAY > scout.releaseWithinDays) continue;
    const files = pickDownloads(rel);
    if (!Object.keys(files).length) continue;
    // Карточка автора, если он её положил. Испорченный файл не мешает: поля угадываются как обычно.
    const own = await fetchManifest(gh, repo.full_name);
    if (own?.problems.length) console.warn(`${repo.full_name}: ${MANIFEST_FILE}: ${own.problems.join('; ')}`);
    out.push({ repo, latest, files, manifest: own?.manifest });
    if (out.length >= scout.perRun) break;
  }
  return out;
}

function issueFor({ repo, latest, files, manifest }) {
  const L = FORM_LABELS.ru;
  // Карточка автора важнее догадок разведчика
  const own = manifest || {};
  const text = own.authorText?.en || Object.values(own.authorText || {})[0];
  const cat = own.category || guessCategory(repo);
  const name = own.name ? oneLine(own.name, 40) : prettyName(repo.name);
  const platforms = own.os ? [...own.os].map(code => OS_CODE_LABEL[code]) : Object.keys(OS_LABEL).filter(os => files[os]).map(os => OS_LABEL[os]);
  const fileList = Object.keys(OS_LABEL).filter(os => files[os]).map(os => `${OS_LABEL[os]}: \`${files[os].files[0].name}\``).join('<br>');
  const field = (label, value) => `### ${label}\n\n${value}`;
  const body = [
    'Разведчик нашёл приложение, которое подходит под правила каталога.',
    '',
    manifest
      ? `Поля ниже взяты из \`${MANIFEST_FILE}\` в репозитории: их заполнил автор. Чтобы добавить приложение на главную, поставьте метку \`approved\`. Если не подходит, просто закройте задачу: разведчик больше его не предложит.`
      : 'Проверьте поля ниже и поправьте их прямо в описании задачи: название разведчик собирает из имени репозитория, а категорию угадывает по темам и описанию. Чтобы добавить приложение на главную, поставьте метку `approved`. Если не подходит, просто закройте задачу: разведчик больше его не предложит.',
    scout.autoApproveDays ? `Если ничего не делать, через ${scout.autoApproveDays} дн. робот одобрит находку сам, при условии что репозиторий всё ещё подходит под правила. Чтобы этого не случилось, закройте задачу или поставьте метку \`blocked\`.` : '',
    '',
    '| | |',
    '|---|---|',
    `| Репозиторий | [${repo.full_name}](https://github.com/${repo.full_name}) |`,
    `| Звёзды | ${repo.stargazers_count.toLocaleString('ru-RU')} |`,
    `| Лицензия | ${repo.license.spdx_id} |`,
    `| Последний релиз | [${latest.tagName}](${latest.url}), ${fmtDate(latest.publishedAt)} |`,
    `| Файлы для «Скачать» | ${fileList} |`,
    repo.topics?.length ? `| Темы | ${repo.topics.slice(0, 12).join(', ')} |` : '',
    own.authorText ? `| ${MANIFEST_FILE} | описания автора: ${Object.keys(own.authorText).join(', ')} |` : '',
    /^https?:\/\/[^\s|<>]+$/.test(repo.homepage || '') ? `| Сайт | ${repo.homepage} |` : '',
    '',
    field(L.repo, repo.full_name),
    field(L.name, name),
    field(L.category, cat),
    // Тексты автора проходят ту же чистку, что и описание репозитория: без упоминаний и меток
    field(L.desc, oneLine(text?.desc || repo.description, 90)),
    field(L.about, oneLine(text?.about || text?.desc || repo.description, 600)),
    field(L.platforms, platforms.join(', ')),
    field(L.glyph, CAT_GLYPH[cat]),
    field(L.color, colorFor(repo.full_name)),
    '',
    `<!-- ${MARK} ${JSON.stringify({ repo: repo.full_name, stars: repo.stargazers_count })} -->`,
  ].join('\n').replace(/\n{3,}/g, '\n\n');
  return { title: `Находка: ${name} (${repo.full_name})`, body, cat, platforms };
}

async function main() {
  if (!hasToken) console.warn('Нет GITHUB_TOKEN: поиск GitHub без токена сильно ограничен.');
  const known = await knownRepos();
  const repos = await search(known);
  const picks = await withFiles(repos);
  if (!picks.length) {
    console.log(`Новых находок нет. Просмотрено репозиториев: ${repos.length}, запросов к GitHub: ${requestCount()}.`);
    return;
  }
  if (!DRY) {
    const labels = new Set((await ghAll(`/repos/${HOME}/labels`)).map(l => l.name));
    if (!labels.has('scout')) await gh(`/repos/${HOME}/labels`, { method: 'POST', body: { name: 'scout', color: '5E5CE6', description: 'Находка робота-разведчика' } });
  }
  for (const pick of picks) {
    const issue = issueFor(pick);
    console.log(`${pick.repo.full_name} · ★ ${pick.repo.stargazers_count} · ${issue.cat} · ${issue.platforms.join(', ')} · ${pick.latest.tagName} от ${fmtDate(pick.latest.publishedAt)}\n    ${oneLine(pick.repo.description, 200)}`);
    await change(`задача: ${issue.title}`, () => gh(`/repos/${HOME}/issues`, { method: 'POST', body: { title: issue.title, body: issue.body, labels: ['scout'] } }));
  }
  console.log(`Находок: ${picks.length}. Просмотрено репозиториев: ${repos.length}, запросов к GitHub: ${requestCount()}.`);
}

await main();

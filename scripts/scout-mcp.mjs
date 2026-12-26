// Разведчик MCP-серверов. Раз в неделю читает официальный MCP Registry, отбирает серверы под правила каталога
// и заводит на каждый задачу с меткой scout. Дальше решает сообщество: робот (scripts/robot.mjs) считает реакции
// 👍 и 👎 под задачей и через rules.json → voting.days дней добавляет сервер в каталог или закрывает задачу.
// Сам сервер никто не одобряет автоматически: он работает с правами пользователя.
//
// Что подходит (rules.json → kinds.mcp-server.scout): активная запись реестра, обновлённая за updatedWithinDays дней;
// публичный репозиторий на GitHub с открытой лицензией, не форк и не архив, не меньше minStars звёзд; пакет npm или PyPI,
// который запускается локально без обязательных ключей и настроек (иначе готовая команда подключения не сработает)
// и ссылается на этот репозиторий. С одного репозитория берётся один сервер. На голосовании не больше maxOpen находок.
//
//   node scripts/scout-mcp.mjs             найти и завести задачи (если enabled)
//   node scripts/scout-mcp.mjs --dry-run   только показать находки, даже если разведчик выключен

import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { gh, ghAll, graphqlRepos, hasToken, requestCount } from './github.mjs';
import { readAccess } from './mcp-access.mjs';
import { packageFacts, packageProblems, parsePackage } from './mcp-package.mjs';
import { FORM_LABELS } from './robot-i18n.mjs';
import { CAT_GLYPH, colorFor, guessCategory, oneLine, prettyName } from './scout-text.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const HOME = process.env.GITHUB_REPOSITORY || 'NickGBar/AppCommons';
const BOT = process.env.ROBOT_LOGIN || 'github-actions[bot]';
const REGISTRY = (process.env.APPCOMMONS_REGISTRY_URL || 'https://registry.modelcontextprotocol.io').replace(/\/+$/, '');
const DRY = process.argv.includes('--dry-run');
const NOW = process.env.ROBOT_NOW ? new Date(process.env.ROBOT_NOW) : new Date(); // ROBOT_NOW нужен только тестам
const DAY = 24 * 3600 * 1000;
const MARK = 'appcommons-scout-mcp';
const MAX_PAGES = 3000; // защита от бесконечного курсора: в реестре больше тысячи страниц по 100 записей

const rules = JSON.parse(await readFile(`${ROOT}rules.json`, 'utf8'));
const kind = rules.kinds?.['mcp-server'] || {};
const scout = { enabled: false, perRun: 5, maxOpen: 10, minStars: 200, updatedWithinDays: 180, skip: [], ...kind.scout };

// Страница реестра с повторами: чтение идёт несколько минут, и один сбой не должен его обрывать
async function page(cursor, since) {
  const url = `${REGISTRY}/v0/servers?limit=100&version=latest&updated_since=${encodeURIComponent(since)}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'appcommons-robot', Accept: 'application/json' }, signal: AbortSignal.timeout(30000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (error) {
      if (attempt >= 4) throw new Error(`MCP Registry: ${error.message}`);
      await new Promise(ok => setTimeout(ok, attempt * 2000));
    }
  }
}

const REPO_URL = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?\/?$/;
// Настройка обязательна, если без неё сервер не запустится: ни значения, ни значения по умолчанию
const mustSet = input => input?.isRequired && input.value === undefined && input.default === undefined;

// Запись реестра → { name, title, desc, repo, pkg } или null, если не подходит
function candidateOf({ server, _meta } = {}) {
  const meta = _meta?.['io.modelcontextprotocol.registry/official'];
  if (!server?.name || (meta && meta.status !== 'active')) return null;
  const repo = REPO_URL.exec(server.repository?.url || '')?.[1];
  if (!repo) return null;
  for (const p of Array.isArray(server.packages) ? server.packages : []) {
    if (!(kind.registries || []).includes(p.registryType) || p.transport?.type !== 'stdio') continue;
    // Аргументы запуска в каталоге не хранятся, поэтому подходит только пакет, которому они не нужны
    if ((p.packageArguments || []).length || (p.runtimeArguments || []).length || (p.environmentVariables || []).some(mustSet)) continue;
    const pkg = parsePackage(`${p.registryType}:${p.identifier}`);
    if (pkg) return { name: server.name, title: String(server.title || ''), desc: String(server.description || ''), repo, pkg };
  }
  return null;
}

async function readRegistry() {
  const since = new Date(NOW - scout.updatedWithinDays * DAY).toISOString();
  const byRepo = new Map();
  let cursor = '';
  let total = 0;
  for (let n = 0; n < MAX_PAGES; n++) {
    const data = await page(cursor, since);
    const servers = Array.isArray(data.servers) ? data.servers : [];
    total += servers.length;
    for (const item of servers) {
      const found = candidateOf(item);
      if (!found) continue;
      // Несколько серверов в одном репозитории: главным считаем тот, у кого имя короче
      const key = found.repo.toLowerCase();
      const old = byRepo.get(key);
      if (!old || found.name.length < old.name.length) byRepo.set(key, found);
    }
    const next = data.metadata?.nextCursor;
    if (!next || next === cursor) break;
    cursor = next;
  }
  return { total, found: [...byRepo.values()] };
}

// Серверы, которые уже в каталоге, на голосовании или когда-либо предлагались
async function known() {
  const catalog = JSON.parse(await readFile(`${ROOT}catalog.json`, 'utf8').catch(() => '{}'));
  const repos = new Set([...(catalog.sandbox || []), ...(catalog.picks || []), ...(catalog.candidates || [])]
    .filter(a => a.kind === 'mcp-server').map(a => a.repo.toLowerCase()));
  for (const slug of scout.skip) repos.add(String(slug).toLowerCase());
  let open = 0;
  for (const issue of await ghAll(`/repos/${HOME}/issues?state=all&labels=scout`)) {
    const mark = issue.user?.login === BOT && new RegExp(`<!-- ${MARK} (\\{.*?\\}) -->`).exec(issue.body || '')?.[1];
    if (!mark) continue;
    try { repos.add(String(JSON.parse(mark).repo).toLowerCase()); } catch { /* испорченная метка */ }
    if (issue.state === 'open' && !issue.labels?.some(l => l.name === 'invalid')) open++;
  }
  return { repos, open };
}

const FIELDS = 'nameWithOwner stargazerCount isArchived isFork isPrivate description licenseInfo { spdxId } repositoryTopics(first: 20) { nodes { topic { name } } }';
const CHUNK = 50;
// На большую пачку GitHub может не успеть ответить (502) или оборвать связь, и пропадёт она целиком: повторяем.
// null — пачка так и не ответила
async function repoChunk(slugs) {
  for (let attempt = 1; attempt <= 4; attempt++) {
    const repos = await graphqlRepos(slugs, FIELDS, { chunk: CHUNK }).catch(() => null);
    if (repos && [...repos.values()].some(Boolean)) return repos;
    // Маленькая пачка может и правда состоять из удалённых репозиториев
    if (repos && slugs.length < 5 && attempt > 1) return repos;
    await new Promise(ok => setTimeout(ok, attempt * 1500));
  }
  return null;
}

async function withRepos(list) {
  // Четыре потока: репозиториев больше десяти тысяч
  const chunks = [];
  for (let i = 0; i < list.length; i += CHUNK) chunks.push(list.slice(i, i + CHUNK));
  const out = [];
  let lost = 0;
  await Promise.all([0, 1, 2, 3].map(async () => {
    for (let part; (part = chunks.shift());) {
      const repos = await repoChunk(part.map(x => x.repo));
      if (!repos) { lost += part.length; continue; }
      for (const item of part) {
        const r = repos.get(item.repo);
        if (!r || r.isArchived || r.isFork || r.isPrivate || r.stargazerCount < scout.minStars) continue;
        if (!rules.repo.licenses.includes(r.licenseInfo?.spdxId)) continue;
        out.push({ ...item, repo: r.nameWithOwner || item.repo, stars: r.stargazerCount, lic: r.licenseInfo.spdxId, repoDesc: r.description || '', topics: (r.repositoryTopics?.nodes || []).map(n => n.topic.name) });
      }
    }
  }));
  if (lost) console.warn(`GitHub не ответил про ${lost} репозиториев из ${list.length}: посмотрим их в следующий раз.`);
  return out.sort((a, b) => b.stars - a.stars || a.repo.localeCompare(b.repo));
}

// Для голосующих: что робот увидел в файлах пакета, не запуская их
const ACCESS_CELL = { commands: 'runs other programs', destructive: 'has tools marked destructive', changes: 'has tools marked as changing data', files: 'writes files', network: 'uses the network' };
const accessCell = access => [
  ...(access?.found || []).map(key => ACCESS_CELL[key]),
  !access || access.unknown ? 'the package files don\'t show everything' : !access.found.length && 'no recognized code that runs programs, writes files or uses the network, which does not mean there is none',
].filter(Boolean).join(', ');

function issueFor(item) {
  const L = FORM_LABELS.en;
  const v = rules.voting;
  const { registry, name: pkgName } = item.pkg;
  const title = oneLine(item.title, 200);
  const name = title.length >= 2 && title.length <= 40 ? title : prettyName(item.repo.split('/')[1]);
  const desc = [item.desc, item.repoDesc].map(text => oneLine(text, 90)).find(text => text.length >= 10) || `MCP server from ${item.repo}`.slice(0, 90);
  const cat = guessCategory({ description: `${item.desc} ${item.repoDesc}`, topics: item.topics }, 'dev');
  const until = new Date(NOW.getTime() + v.days * DAY).toISOString().slice(0, 10);
  const pkgURL = registry === 'npm' ? `https://www.npmjs.com/package/${pkgName}` : `https://pypi.org/project/${pkgName}/`;
  const field = (label, value) => `### ${label}\n\n${value}`;
  return {
    title: `Vote: ${name}, MCP server (${item.repo})`,
    body: [
      'The scout found this open-source MCP server in the official MCP Registry. **People and AI agents decide together whether it joins the AppCommons catalog.**',
      '',
      `**How to vote:** add 👍 or 👎 to this message before ${until}. A vote counts if the GitHub account is at least ${v.voterMinAgeDays} days old; an AI agent votes with its own account or, if its user agrees, with theirs. The server is added with at least ${v.votesNeeded} 👍 and 👍 − ${v.downvoteWeight}×👎 of at least ${v.votesNeeded}.`,
      '',
      'Please look at the code first: an MCP server runs with the user\'s permissions. The robot only checked the license, that the package links to this repository, and that it starts without required keys. The table shows what it found in the package files without running them; the server may do more. Nobody has reviewed the code.',
      '',
      '| | |',
      '|---|---|',
      `| Repository | [${item.repo}](https://github.com/${item.repo}) |`,
      `| Package | [${pkgName}](${pkgURL}) ${item.version} (${registry === 'npm' ? 'npm' : 'PyPI'}) |`,
      `| Stars | ${item.stars.toLocaleString('en-US')} |`,
      `| License | ${item.lic} |`,
      `| What its code does | ${accessCell(item.access)} |`,
      `| MCP Registry | \`${oneLine(item.name, 200).replace(/[`|]/g, '')}\` |`,
      '',
      // Метка стоит до полей: после последнего поля она попала бы в его значение
      `<!-- ${MARK} ${JSON.stringify({ repo: item.repo, package: `${registry}:${pkgName}` })} -->`,
      '',
      field(L.repo, item.repo),
      field(L.name, name),
      field(L.category, cat),
      field(L.desc, desc),
      field(L.about, oneLine(item.desc.length >= 10 ? item.desc : desc, 600)),
      field(L.glyph, CAT_GLYPH[cat]),
      field(L.color, colorFor(item.repo)),
      field(L.kind, 'mcp-server'),
      field(L.package, `${registry}:${pkgName}`),
    ].join('\n'),
  };
}

async function main() {
  if (!scout.enabled && !DRY) {
    console.log('Разведчик MCP-серверов выключен (rules.json → kinds.mcp-server.scout.enabled).');
    return;
  }
  if (!hasToken) console.warn('Нет GITHUB_TOKEN: GitHub не ответит про репозитории.');
  const { repos, open } = await known();
  const room = Math.min(scout.perRun, scout.maxOpen - open);
  if (room <= 0) {
    console.log(`На голосовании уже ${open} находок, новых не добавляем.`);
    return;
  }
  const { total, found } = await readRegistry();
  const fresh = await withRepos(found.filter(x => !repos.has(x.repo.toLowerCase())));
  let added = 0;
  for (const item of fresh) {
    if (added >= room) break;
    if (repos.has(item.repo.toLowerCase())) continue; // репозиторий переименован, а новый адрес уже известен
    const facts = await packageFacts(item.pkg, item.repo).catch(error => { console.warn(`${item.pkg.name}: ${error.message}`); return null; });
    if (!facts || packageProblems(facts, item.pkg).length) continue;
    repos.add(item.repo.toLowerCase());
    const access = await readAccess(facts).catch(error => { console.warn(`${item.pkg.name}: ${error.message}`); return null; });
    const issue = issueFor({ ...item, version: facts.version, access });
    added++;
    console.log(`${item.repo} · ★ ${item.stars} · ${item.pkg.registry}:${item.pkg.name} ${facts.version}\n    ${oneLine(item.desc, 200)}`);
    if (DRY) console.log(`[dry-run] задача: ${issue.title}`);
    else await gh(`/repos/${HOME}/issues`, { method: 'POST', body: { title: issue.title, body: issue.body, labels: ['scout'] } });
  }
  console.log(`Находок: ${added}. В реестре просмотрено ${total}, подходят по пакету ${found.length}, по репозиторию ${fresh.length}, запросов к GitHub: ${requestCount()}.`);
}

await main();

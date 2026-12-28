// Поддельный GitHub API для проверки scripts/robot.mjs. Состояние в памяти, управление через /__*.
import { createServer } from 'node:http';

const PORT = Number(process.env.MOCK_PORT || 3141);
const HOME = 'NickGBar/AppCommons';
const BOT = 'github-actions[bot]';
const DAY = 86400000;
const T0 = Date.parse(process.env.T0 || '2026-10-22T12:00:00Z');
const ago = days => new Date(T0 - days * DAY).toISOString();

const form = f => [
  `### Репозиторий\n\n${f.repo}`,
  `### Название\n\n${f.name}`,
  `### Категория\n\n${f.category}`,
  `### Коротко о приложении\n\n${f.desc}`,
  `### Подробное описание\n\n${f.about || '_No response_'}`,
  `### Платформы\n\n${f.platforms || '_No response_'}`,
  `### Значок\n\n${f.glyph || '_No response_'}`,
  `### Цвет значка\n\n${f.color || '_No response_'}`,
  `### Подтверждения\n\n${(f.consents ?? 3) >= 1 ? '- [X]' : '- [ ]'} Бесплатно\n${(f.consents ?? 3) >= 2 ? '- [X]' : '- [ ]'} Автор\n${(f.consents ?? 3) >= 3 ? '- [X]' : '- [ ]'} Понимаю`,
].join('\n\n');
const report = (repo, reason = 'Другое') => `### Репозиторий\n\n${repo}\n\n### Причина\n\n${reason}\n\n### Подробности\n\nТест`;

let nextComment = 1000;
const issue = (number, login, title, body, labels = []) => ({ number, title, body, state: 'open', user: { login }, labels: labels.map(name => ({ name })), created_at: ago(1) });
const state = {
  labels: [],
  issues: [
    issue(1, 'alice', 'Заявка: Tiny Timer', form({ repo: 'https://github.com/alice/tiny-timer', name: 'Tiny Timer', category: 'work', desc: 'Минималистичный таймер для фокуса', about: 'Подробно\nо таймере', platforms: 'macOS, Linux, веб', glyph: 'check', color: 'Зелёный' }), ['submission']),
    issue(2, 'bob', 'Заявка: Bad', form({ repo: 'bob/bad', name: 'B', category: 'nope', desc: 'коротко', consents: 2 }), ['submission']),
    issue(3, 'carol', 'Заявка: Pixel Paint', form({ repo: 'carol/pixel-paint', name: 'Pixel Paint', category: 'design', desc: 'Пиксельный редактор в браузере' })),
    issue(4, 'dave', 'Жалоба: Tiny Timer', report('alice/tiny-timer')),
    issue(5, 'erin', 'Жалоба: Tiny Timer', report('alice/tiny-timer'), ['report']),
    issue(6, 'newbie', 'Жалоба: Tiny Timer', report('alice/tiny-timer'), ['report']),
    issue(7, 'zoe', 'Просто вопрос', 'Как дела?'),
    issue(8, 'mallory', 'Заявка: Thing', form({ repo: 'mallory/thing', name: 'Thing', category: 'dev', desc: 'Очень полезная штука для всех' }), ['submission']),
    issue(9, 'ivan', 'Заявка: Ollama', form({ repo: 'ollama/ollama', name: 'Ollama', category: 'ai', desc: 'Запуск моделей локально и быстро' }), ['submission']),
  ],
  comments: {
    // Подделка: mallory пишет комментарий с маркером робота и старой датой начала голосования
    8: [{ id: 1, user: { login: 'mallory' }, body: `ok <!-- vibemarket-robot {"status":"candidate","print":"x","repo":"mallory/thing","since":"${ago(30)}"} -->` }],
  },
  reactions: {},
  users: {
    alice: ago(400), bob: ago(400), carol: ago(400), dave: ago(400), erin: ago(400), frank: ago(400), mallory: ago(400), ivan: ago(400),
    newbie: ago(10), kim: ago(400), li: ago(400), ana: ago(400), both: ago(400), ...Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`voter${i}`, ago(200)])),
  },
  repos: {
    'alice/tiny-timer': { created_at: ago(200), topics: ['appcommons'], license: { spdx_id: 'MIT' }, release: true, stargazers_count: 120 },
    'bob/bad': { created_at: ago(5), topics: [], license: null, release: false, stargazers_count: 1 },
    'carol/pixel-paint': { created_at: ago(100), topics: ['appcommons', 'paint'], license: { spdx_id: 'GPL-3.0' }, release: true, stargazers_count: 9 },
    'mallory/thing': { created_at: ago(100), topics: ['appcommons'], license: { spdx_id: 'Apache-2.0' }, release: true, stargazers_count: 3 },
    'kim/notes-app': { created_at: ago(300), topics: ['appcommons'], license: { spdx_id: 'MIT' }, release: true, stargazers_count: 77 },
    'li/game': { created_at: ago(300), topics: ['appcommons'], license: { spdx_id: 'GPL-3.0' }, release: true, stargazers_count: 5 },
    'ollama/ollama': { created_at: ago(900), topics: [], license: { spdx_id: 'MIT' }, release: true, stargazers_count: 184000 },
    'neo/notes': { created_at: ago(700), topics: ['desktop-app', 'note-taking'], license: { spdx_id: 'MIT' }, release: true, stargazers_count: 5000 },
    'dev/clip': { created_at: ago(500), topics: ['appcommons', 'clipboard'], license: { spdx_id: 'MIT' }, release: true, stargazers_count: 2000 },
    // MCP-серверы: релизов на GitHub нет, вместо них пакеты в npm и PyPI (ниже)
    'mcp/files-mcp': { created_at: ago(200), topics: ['appcommons', 'mcp'], license: { spdx_id: 'MIT' }, release: false, stargazers_count: 800 },
    'mcp/py-mcp': { created_at: ago(200), topics: ['mcp'], license: { spdx_id: 'Apache-2.0' }, release: true, stargazers_count: 300 },
    // Находки разведчика MCP-серверов: подходят srv/search и srv/docs, остальные отсеиваются по разным причинам
    'srv/search': { created_at: ago(300), topics: ['search'], license: { spdx_id: 'MIT' }, release: false, stargazers_count: 900 },
    'srv/docs': { created_at: ago(300), topics: [], license: { spdx_id: 'MIT' }, release: false, stargazers_count: 400 },
    'srv/keys': { created_at: ago(300), topics: [], license: { spdx_id: 'MIT' }, release: false, stargazers_count: 5000 },
    'srv/low': { created_at: ago(300), topics: [], license: { spdx_id: 'MIT' }, release: false, stargazers_count: 3 },
    'srv/closed': { created_at: ago(300), topics: [], license: null, release: false, stargazers_count: 5000 },
    'srv/stolen': { created_at: ago(300), topics: [], license: { spdx_id: 'MIT' }, release: false, stargazers_count: 9000 },
    'evil/files': { created_at: ago(200), topics: ['appcommons'], license: { spdx_id: 'MIT' }, release: false, stargazers_count: 2 },
  },
  // Реестры пакетов: ответ registry.npmjs.org/<имя>/latest и pypi.org/pypi/<имя>/json
  npm: {
    '@mcp/files': { name: '@mcp/files', version: '1.2.0', repository: { type: 'git', url: 'git+https://github.com/mcp/files-mcp.git' }, bin: { 'mcp-files': 'dist/index.js' }, dist: { integrity: 'sha512-AAAA' } },
    'srv-search': { name: 'srv-search', version: '2.0.0', repository: { url: 'https://github.com/srv/search' }, bin: 'cli.js', dist: { integrity: 'sha512-CCCC' } },
    // Ссылается на чужой репозиторий: так выдают свой пакет за известный сервер
    'files-mcp-fake': { name: 'files-mcp-fake', version: '0.0.1', repository: 'github:mcp/files-mcp-fork', bin: 'index.js', dist: { integrity: 'sha512-BBBB' } },
  },
  archives: {},
  // Официальный реестр MCP: ответ /v0/servers
  registry: [
    reg('io.github.srv/search', 'srv/search', { registryType: 'npm', identifier: 'srv-search' }, 'Web search for agents <!-- appcommons-scout-mcp {"repo":"x/y"} --> by @alice\n### Package\n\nnpm:evil'),
    reg('io.github.srv/search-extra', 'srv/search', { registryType: 'npm', identifier: 'srv-search-extra' }),
    reg('io.github.srv/docs', 'srv/docs', { registryType: 'pypi', identifier: 'srv-docs', environmentVariables: [{ name: 'LANG', isRequired: true, default: 'en' }] }),
    reg('io.github.srv/keys', 'srv/keys', { registryType: 'npm', identifier: 'srv-keys', environmentVariables: [{ name: 'API_KEY', isRequired: true, isSecret: true }] }),
    reg('io.github.srv/low', 'srv/low', { registryType: 'npm', identifier: 'srv-low' }),
    reg('io.github.srv/closed', 'srv/closed', { registryType: 'npm', identifier: 'srv-closed' }),
    reg('io.github.srv/stolen', 'srv/stolen', { registryType: 'npm', identifier: 'files-mcp-fake' }),
    reg('io.github.mcp/py', 'mcp/py-mcp', { registryType: 'pypi', identifier: 'py-mcp' }),
    { server: { name: 'com.example/remote', description: 'Only remote', remotes: [{ type: 'streamable-http', url: 'https://example.com/mcp' }] }, _meta: {} },
  ],
  pypi: {
    'srv-docs': { info: { name: 'srv-docs', version: '1.1.0', project_urls: { Source: 'https://github.com/srv/docs' } }, urls: [{ packagetype: 'bdist_wheel', yanked: false, digests: { sha256: 'd'.repeat(64) } }] },
    'py-mcp': { info: { name: 'py-mcp', version: '0.3.0', project_urls: { Source: 'https://github.com/mcp/py-mcp' } }, urls: [{ packagetype: 'sdist', yanked: false, digests: { sha256: 'c'.repeat(64) } }] },
  },
  // appcommons.json в репозиториях приложений: строка, как она лежит в файле
  manifests: {},
  // Часы для задач, которые заводят робот и разведчик: created_at новой задачи
  now: null,
  // Поиск разведчика: подходит только neo/notes, остальные отсеиваются по разным причинам
  search: [
    { full_name: 'neo/notes', name: 'notes', description: 'Fast local-first notes app with markdown and sync', stargazers_count: 5000, license: { spdx_id: 'MIT' }, topics: ['desktop-app', 'note-taking'] },
    { full_name: 'old/editor', name: 'editor', description: 'A text editor that was popular once', stargazers_count: 9000, license: { spdx_id: 'MIT' }, topics: ['desktop-app'] },
    { full_name: 'lib/toolkit', name: 'toolkit', description: 'A UI framework for desktop apps', stargazers_count: 20000, license: { spdx_id: 'MIT' }, topics: ['desktop-app'] },
    { full_name: 'closed/app', name: 'app', description: 'Nice app with a custom license', stargazers_count: 8000, license: { spdx_id: 'NOASSERTION' }, topics: ['desktop-app'] },
    { full_name: 'ollama/ollama', name: 'ollama', description: 'Run models locally', stargazers_count: 184000, license: { spdx_id: 'MIT' }, topics: ['desktop-app'] },
    { full_name: 'src/only', name: 'only', description: 'Great app, build it from source', stargazers_count: 7000, license: { spdx_id: 'MIT' }, topics: ['desktop-app'] },
  ],
  // Релизы для кнопки «Скачать». graphqlLimit: сколько файлов отдаёт GraphQL, остальное только через REST.
  failReleases: false,
  releases: {
    'ollama/ollama': [rel(1, 'v1', true, ['Ollama.dmg', 'OllamaSetup.exe', 'ollama-linux-amd64.tar.zst', 'ollama-linux-amd64-rocm.tar.zst', 'sha256sum.txt', 'ollama-linux-arm64.tar.zst'])],
    'VSCodium/vscodium': [{ ...rel(77, '1.0', true, ['VSCodium-1.0.src.tar.gz', 'VSCodium.sha256', 'codium-reh-linux-x64.tar.gz', 'VSCodiumUserSetup-x64-1.0.exe', 'VSCodium.arm64.1.0.dmg', 'VSCodium.x64.1.0.dmg']), graphqlLimit: 2 }],
    'tauri-apps/tauri': [rel(5, 'tauri-cli-v2', true, ['cargo-tauri-x86_64-apple-darwin.zip'])],
    'bitwarden/clients': [
      rel(9, 'cli-v2', false, ['bw-macos-2.zip', 'bw-windows-2.zip'], ago(1)),
      rel(8, 'desktop-v1', true, ['Bitwarden-1-universal.dmg', 'Bitwarden-Installer-1.exe'], ago(3)),
    ],
    // FreeTube выпускает все версии как бету: rules.json разрешает ему предварительные релизы
    'FreeTubeApp/FreeTube': [{ ...rel(41, 'v1-beta', true, ['freetube-1-beta-mac-arm64.dmg', 'freetube-1-beta-setup-x64.exe']), isPrerelease: true }],
    // А Tauri не разрешает: бета пропускается
    'zed-industries/zed': [{ ...rel(43, 'v9-pre', true, ['Zed-aarch64.dmg']), isPrerelease: true }],
    'immich-app/immich': [rel(42, 'v3', true, ['app-arm64-v8a-release.apk', 'app-release.apk', 'app-x86_64-release.apk', 'app-armeabi-v7a-release.apk'])],
    // Размеры по порядку: 1, 2, 3 МБ. 32-битный установщик меньше x64, общий для всех процессоров — того же размера
    'notepad-plus-plus/notepad-plus-plus': [rel(44, 'v8', true, ['npp.8.Installer.exe', 'npp.8.Installer.x64.exe', 'npp.8.Installer.arm64.exe'])],
    // Набор файлов как у ONLYOFFICE: рядом с программой лежат дополнения и справка
    'LibreOffice/core': [rel(45, 'v10', true, ['addon-mac-arm.zip', 'addon-win-x64.zip', 'Office-arm.dmg', 'Office_x64.exe', 'office-help_all.deb', 'office_amd64.deb', 'office-help.noarch.rpm', 'office.x86_64.rpm'])],
    'neo/notes': [rel(31, 'v2', true, ['Notes-2.dmg', 'Notes-Setup-2.exe', 'notes-2.AppImage', 'checksums.txt'])],
    'dev/clip': [rel(34, 'v1.4', true, ['Clip-1.4.dmg'], new Date(T0 + 17 * DAY).toISOString())],
    'old/editor': [rel(32, 'v1', true, ['Editor-1.dmg'], ago(800))],
    'src/only': [rel(33, 'v3', true, [])],
    // У MCP-сервера есть релиз с файлами, но кнопке «Скачать» он не нужен
    'mcp/py-mcp': [rel(35, 'v0.3.0', true, ['py-mcp-0.3.0.dmg'])],
    'mullvad/mullvadvpn-app': [
      rel(21, 'android/2', true, ['MullvadVPN-2.apk'], ago(1)),
      rel(20, '2026.1', false, ['MullvadVPN-2026.1.pkg', 'MullvadVPN-2026.1_x64.exe'], ago(5)),
      { ...rel(19, '2026.2-beta1', false, ['MullvadVPN-2026.2-beta1.pkg'], ago(0.5)), isPrerelease: true },
    ],
  },
};

function reg(name, repo, pkg, description = `MCP server ${name} for agents`) {
  return { server: { name, description, version: '1.0.0', repository: { url: `https://github.com/${repo}`, source: 'github' }, packages: [{ transport: { type: 'stdio' }, ...pkg }] }, _meta: { 'io.modelcontextprotocol.registry/official': { status: 'active', isLatest: true } } };
}

function rel(id, tag, latest, names, published = ago(2)) {
  return {
    databaseId: id, tagName: tag, isDraft: false, isPrerelease: false, isLatest: latest, publishedAt: published, url: `https://github.example/releases/tag/${tag}`,
    assets: names.map((name, i) => ({ name, size: 1000000 * (i + 1), downloadUrl: `https://github.example/download/${tag}/${name}`, digest: `sha256:${String(i).repeat(64)}` })),
  };
}

const json = (res, status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(body === undefined ? '' : JSON.stringify(body)); };
const readBody = async req => { let b = ''; for await (const c of req) b += c; return b ? JSON.parse(b) : {}; };
const findIssue = n => state.issues.find(i => i.number === Number(n));
const log = [];

createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const p = url.pathname;
  const page = Number(url.searchParams.get('page') || 1);
  const list = items => json(res, 200, page > 1 ? [] : items);
  const m = (re) => re.exec(p);
  let r;
  // --- управление тестом ---
  if (p === '/__state') return json(res, 200, { ...state, log });
  if (req.method === 'POST' && p === '/__fail-releases') { state.failReleases = (await readBody(req)).on; return json(res, 200, {}); }
  if (req.method === 'POST' && p === '/__react') { const b = await readBody(req); (state.reactions[b.issue] ||= []).push({ content: b.content, user: { login: b.user }, created_at: b.at }); return json(res, 200, {}); }
  if (req.method === 'POST' && p === '/__issue') { const b = await readBody(req); state.issues.push({ ...issue(b.number, b.login, b.title, b.body ?? (b.kind === 'report' ? report(b.repo) : form(b.form)), b.labels || []), ...(b.at && { created_at: b.at }) }); return json(res, 200, {}); }
  if (req.method === 'POST' && p === '/__label') { const b = await readBody(req); findIssue(b.issue).labels.push({ name: b.name }); return json(res, 200, {}); }
  if (req.method === 'POST' && p === '/__release') { const b = await readBody(req); state.releases[b.repo] = [rel(500 + Object.keys(state.releases).length, 'v1', true, b.names, b.at)]; return json(res, 200, {}); }
  if (req.method === 'POST' && p === '/__user') { const b = await readBody(req); state.users[b.login] = b.at; return json(res, 200, {}); }
  if (req.method === 'POST' && p === '/__patch') { const b = await readBody(req); Object.assign(findIssue(b.issue), b.patch); return json(res, 200, {}); }
  if (req.method === 'POST' && p === '/__edit') { const b = await readBody(req); findIssue(b.issue).body = form(b.form); return json(res, 200, {}); }
  // История до переименования VibeMarket → AppCommons: служебные метки робота и разведчика со старым именем
  if (req.method === 'POST' && p === '/__legacy-marks') {
    for (const list of Object.values(state.comments)) for (const c of list) if (c.user?.login === BOT) c.body = c.body.replace('<!-- appcommons-robot ', '<!-- vibemarket-robot ');
    for (const i of state.issues) i.body = (i.body || '').replace('<!-- appcommons-scout ', '<!-- vibemarket-scout ');
    return json(res, 200, {});
  }
  if (req.method === 'POST' && p === '/__now') { state.now = (await readBody(req)).at; return json(res, 200, {}); }
  if (req.method === 'POST' && p === '/__search') { state.search.push((await readBody(req)).repo); return json(res, 200, {}); }
  if (req.method === 'POST' && p === '/__manifest') { const b = await readBody(req); if (b.text === null) delete state.manifests[b.repo]; else state.manifests[b.repo] = b.text; return json(res, 200, {}); }
  if (req.method === 'POST' && p === '/__fail-graphql') { state.failGraphql = (await readBody(req)).times; return json(res, 200, {}); }
  if (req.method === 'POST' && p === '/__fail-packages') { state.failPackages = (await readBody(req)).on; return json(res, 200, {}); }
  if (req.method === 'POST' && p === '/__archive') { const b = await readBody(req); state.archives[b.path] = b.body; return json(res, 200, {}); }
  if (req.method === 'POST' && p === '/__npm') { const b = await readBody(req); const old = state.npm[b.name]; state.npm[`${b.name}@${old.version}`] = structuredClone(old); Object.assign(old, b.patch); return json(res, 200, {}); }
  if (req.method === 'POST' && p === '/__pypi') { const b = await readBody(req); const old = state.pypi[b.name]; state.pypi[`${b.name}@${old.info.version}`] = structuredClone(old); Object.assign(old.info, b.patch); return json(res, 200, {}); }
  if (req.method === 'POST' && p === '/__repo') { const b = await readBody(req); state.repos[b.repo] = { ...state.repos[b.repo], ...b.patch }; return json(res, 200, {}); }
  log.push(`${req.method} ${p}${url.search}`);
  // --- реестр MCP: по три записи на странице ---
  if (p === '/v0/servers') {
    const from = Number(url.searchParams.get('cursor') || 0);
    const servers = state.registry.slice(from, from + 3);
    return json(res, 200, { servers, metadata: { count: servers.length, ...(from + 3 < state.registry.length && { nextCursor: String(from + 3) }) } });
  }
  // --- архивы пакетов: собираются в тесте (run.mjs) и приходят в base64 ---
  if (p.startsWith('/npm/-/') || p.startsWith('/files/')) {
    const body = state.archives[p];
    if (state.failPackages || !body) { res.writeHead(state.failPackages ? 503 : 404); return res.end(); }
    res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
    return res.end(Buffer.from(body, 'base64'));
  }
  // --- реестры пакетов ---
  if (state.failPackages && /^\/(npm|pypi)\//.test(p)) return json(res, 503, { error: 'Unavailable' });
  if ((r = m(/^\/npm\/(.+)\/(latest|\d[^/]*)$/))) {
    const name = decodeURIComponent(r[1]);
    const doc = r[2] === 'latest' || state.npm[name]?.version === r[2] ? state.npm[name] : state.npm[`${name}@${r[2]}`];
    return doc ? json(res, 200, doc) : json(res, 404, { error: 'Not found' });
  }
  if ((r = m(/^\/pypi\/pypi\/([^/]+)(?:\/([^/]+))?\/json$/))) {
    const name = decodeURIComponent(r[1]);
    const doc = !r[2] || state.pypi[name]?.info.version === r[2] ? state.pypi[name] : state.pypi[`${name}@${r[2]}`];
    return doc ? json(res, 200, doc) : json(res, 404, { message: 'Not Found' });
  }
  // --- метки ---
  if (p === `/repos/${HOME}/labels`) {
    if (req.method === 'POST') { state.labels.push((await readBody(req)).name); return json(res, 201, {}); }
    return list(state.labels.map(name => ({ name })));
  }
  // --- поиск разведчика ---
  if (p === '/search/repositories') {
    const q = url.searchParams.get('q') || '';
    const topic = /topic:(\S+)/.exec(q)?.[1];
    const min = Number(/stars:>=(\d+)/.exec(q)?.[1] || 0);
    // Без темы — поиск по словам просьбы: каждое слово должно быть в названии или описании
    const words = q.split(' ').filter(w => !w.includes(':'));
    return json(res, 200, { items: state.search.filter(r => (topic ? r.topics.includes(topic) : words.every(w => `${r.name} ${r.description}`.toLowerCase().includes(w))) && r.stargazers_count >= min) });
  }
  // --- issues ---
  if (p === `/repos/${HOME}/issues` && req.method === 'POST') {
    const b = await readBody(req);
    const number = Math.max(0, ...state.issues.map(i => i.number)) + 1;
    state.issues.push({ ...issue(number, BOT, b.title, b.body, b.labels || []), ...(state.now && { created_at: state.now }) });
    return json(res, 201, { number });
  }
  if (p === `/repos/${HOME}/issues` && req.method === 'GET') {
    const st = url.searchParams.get('state');
    const label = url.searchParams.get('labels');
    // Как у GitHub: вместе с задачей приходит и число реакций
    const withReactions = i => ({ ...i, reactions: { '+1': (state.reactions[i.number] || []).filter(r => r.content === '+1').length } });
    return list(state.issues.filter(i => (st === 'all' || i.state === st) && (!label || i.labels.some(l => l.name === label))).map(withReactions));
  }
  if ((r = m(/^\/repos\/NickGBar\/AppCommons\/issues\/(\d+)\/comments$/))) {
    if (req.method === 'POST') { const b = await readBody(req); (state.comments[r[1]] ||= []).push({ id: nextComment++, user: { login: BOT }, body: b.body }); return json(res, 201, {}); }
    return list(state.comments[r[1]] || []);
  }
  if ((r = m(/^\/repos\/NickGBar\/AppCommons\/issues\/comments\/(\d+)$/)) && req.method === 'PATCH') {
    const b = await readBody(req);
    for (const list of Object.values(state.comments)) for (const c of list) if (c.id === Number(r[1])) c.body = b.body;
    return json(res, 200, {});
  }
  if ((r = m(/^\/repos\/NickGBar\/AppCommons\/issues\/(\d+)\/labels$/)) && req.method === 'POST') {
    const b = await readBody(req); const i = findIssue(r[1]);
    for (const name of b.labels) if (!i.labels.some(l => l.name === name)) i.labels.push({ name });
    return json(res, 200, i.labels);
  }
  if ((r = m(/^\/repos\/NickGBar\/AppCommons\/issues\/(\d+)\/labels\/(.+)$/)) && req.method === 'DELETE') {
    const i = findIssue(r[1]); i.labels = i.labels.filter(l => l.name !== decodeURIComponent(r[2])); return json(res, 200, i.labels);
  }
  if ((r = m(/^\/repos\/NickGBar\/AppCommons\/issues\/(\d+)\/reactions$/))) return list(state.reactions[r[1]] || []);
  if ((r = m(/^\/repos\/NickGBar\/AppCommons\/issues\/(\d+)$/)) && req.method === 'PATCH') {
    const b = await readBody(req); Object.assign(findIssue(r[1]), b); return json(res, 200, {});
  }
  // --- пользователи и репозитории приложений ---
  if ((r = m(/^\/users\/([^/]+)$/))) {
    const login = decodeURIComponent(r[1]);
    return state.users[login] ? json(res, 200, { login, type: 'User', created_at: state.users[login] }) : json(res, 404, { message: 'Not Found' });
  }
  if ((r = m(/^\/repos\/([^/]+\/[^/]+)\/contents\/appcommons\.json$/))) {
    const text = state.manifests[r[1]];
    if (text === undefined) return json(res, 404, { message: 'Not Found' });
    return json(res, 200, { type: 'file', name: 'appcommons.json', size: Buffer.byteLength(text), encoding: 'base64', content: Buffer.from(text).toString('base64') });
  }
  if ((r = m(/^\/repos\/([^/]+\/[^/]+)\/releases\/latest$/))) {
    return state.repos[r[1]]?.release ? json(res, 200, { tag_name: 'v1' }) : json(res, 404, { message: 'Not Found' });
  }
  if ((r = m(/^\/repos\/([^/]+\/[^/]+)$/))) {
    const repo = state.repos[r[1]];
    if (!repo || repo.private) return json(res, 404, { message: 'Not Found' });
    return json(res, 200, { full_name: r[1], name: r[1].split('/')[1], private: false, archived: false, fork: false, owner: { login: r[1].split('/')[0] }, ...repo });
  }
  if ((r = m(/^\/repos\/([^/]+\/[^/]+)\/releases\/(\d+)\/assets$/))) {
    const release = (state.releases[r[1]] || []).find(x => String(x.databaseId) === r[2]);
    if (!release) return json(res, 404, { message: 'Not Found' });
    const per = Number(url.searchParams.get('per_page') || 30);
    log.push(`assets ${r[1]} page ${page}`);
    return json(res, 200, release.assets.slice((page - 1) * per, page * per).map(a => ({ name: a.name, size: a.size, browser_download_url: a.downloadUrl, digest: a.digest })));
  }
  if (p === '/graphql' && req.method === 'POST') {
    const { query, variables } = await readBody(req);
    if (state.failGraphql > 0) { state.failGraphql--; return json(res, 502, { message: 'Bad Gateway' }); }
    const releases = query.includes('releases(');
    if (releases && state.failReleases) return json(res, 502, { message: 'Bad Gateway' });
    const data = {};
    for (const key of Object.keys(variables).filter(k => k.startsWith('o'))) {
      const i = key.slice(1);
      const slug = `${variables[key]}/${variables[`n${i}`]}`;
      data[`r${i}`] = releases
        ? { releases: { nodes: (state.releases[slug] || []).map(({ assets, graphqlLimit, ...x }) => ({ ...x, releaseAssets: { totalCount: assets.length, nodes: assets.slice(0, graphqlLimit ?? 100) } })) } }
        : {
          stargazerCount: state.repos[slug]?.stargazers_count ?? 1000,
          ...(query.includes('licenseInfo') && { nameWithOwner: slug, isArchived: false, isFork: false, isPrivate: false, description: '', licenseInfo: state.repos[slug]?.license && { spdxId: state.repos[slug].license.spdx_id }, repositoryTopics: { nodes: (state.repos[slug]?.topics || []).map(name => ({ topic: { name } })) } }),
        };
    }
    return json(res, 200, { data });
  }
  json(res, 404, { message: `mock: ${req.method} ${p}` });
}).listen(PORT, () => console.log(`mock: ${PORT}`));

// Проверка удалённого MCP-сервера (worker/index.mjs) без Cloudflare: обработчик воркера вызывается напрямую
// с настоящими Request и Response, а каталог отдаёт локальный сервер со свежей сборкой сайта.
//   npm test
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const REPO = new URL('../../', import.meta.url).pathname;
const TMP = mkdtempSync(join(tmpdir(), 'appcommons-remote-'));
let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${ok || !detail ? '' : `  → ${detail}`}`);
  if (!ok) failures++;
};

execFileSync('node', [join(REPO, 'scripts/build-site.mjs'), join(TMP, 'site')], { stdio: 'ignore' });
const data = JSON.parse(readFileSync(join(TMP, 'site/apps.json'), 'utf8'));
// Подделка: ссылка на файл не из релизов своего репозитория. Удалённый сервер не должен её отдавать.
const evil = data.apps.find(a => a.id === 'neovim');
evil.downloads = { linux: { tag: 'v9', date: new Date().toISOString(), files: [{ name: 'nvim.AppImage', size: 10, arch: 'x64', kind: 'appimage', sha256: '0'.repeat(64), url: 'https://evil.example/nvim.AppImage' }] } };
// Команда менеджера пакетов: удалённый сервер добавляет её к ссылкам той же системы
const flat = data.apps.find(a => a.id !== 'neovim' && Object.keys(a.downloads || {}).length >= 2);
flat.install = [{ manager: 'flathub', id: 'org.test.App', platforms: ['Linux'], command: 'flatpak install flathub org.test.App' }];
// Тот же сервер отвечает за API GitHub: good/app только с токеном воркера, expired/app отвергает любой токен (истёкший)
const ghRepo = full_name => JSON.stringify({ full_name, private: false, archived: false, fork: false, license: { spdx_id: 'MIT' }, topics: ['appcommons'], created_at: '2020-01-01T00:00:00Z' });
const site = createServer((req, res) => {
  const auth = req.headers.authorization;
  const gh = (status, body = '{}') => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(body); };
  if (req.url.startsWith('/repos/good/app')) return auth === 'Bearer test-gh' ? gh(200, req.url.endsWith('/releases/latest') ? '{}' : ghRepo('good/app')) : gh(403);
  if (req.url.startsWith('/repos/expired/app')) return auth ? gh(401) : gh(200, req.url.endsWith('/releases/latest') ? '{}' : ghRepo('expired/app'));
  if (req.url !== '/apps.json') { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(data));
});
await new Promise(ok => site.listen(0, '127.0.0.1', ok));
const env = { APPCOMMONS_URL: `http://127.0.0.1:${site.address().port}/`, GITHUB_API: `http://127.0.0.1:${site.address().port}`, GITHUB_TOKEN: 'test-gh' };

const worker = (await import(join(REPO, 'worker/index.mjs'))).default;
const BASE = 'https://appcommons-mcp.example.workers.dev';
const call = (path, init) => worker.fetch(new Request(`${BASE}${path}`, init), env);
const post = (body, path = '/mcp') => call(path, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-06-18' },
  body: typeof body === 'string' ? body : JSON.stringify(body),
});
let nextId = 1;
const rpc = async (method, params) => (await post({ jsonrpc: '2.0', id: nextId++, method, params })).json();
const tool = async (name, args) => (await rpc('tools/call', { name, arguments: args })).result;

try {
  const pkg = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8'));

  check('без кода OpenAI адрес подтверждения домена — 404', (await call('/.well-known/openai-apps-challenge')).status === 404);
  const challenge = await worker.fetch(new Request(`${BASE}/.well-known/openai-apps-challenge`), { ...env, OPENAI_APPS_CHALLENGE: 'test-token' });
  check('с кодом OpenAI адрес отдаёт его текстом', challenge.status === 200 && await challenge.text() === 'test-token');
  const home = await call('/');
  const homeText = await home.text();
  check('GET /: справка с адресом /mcp', home.status === 200 && homeText.includes(`${BASE}/mcp`) && homeText.includes(pkg.version), homeText.slice(0, 120));
  const pre = await call('/mcp', { method: 'OPTIONS' });
  check('OPTIONS: CORS для клиентов из браузера', pre.status === 204 && pre.headers.get('Access-Control-Allow-Origin') === '*' && /Mcp-Protocol-Version/i.test(pre.headers.get('Access-Control-Allow-Headers')));
  check('GET /mcp: 405, потока событий нет', (await call('/mcp')).status === 405);
  check('неизвестный адрес: 404', (await call('/admin')).status === 404);

  const initRes = await post({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } });
  const init = await initRes.json();
  check('initialize: JSON, имя и версия пакета', initRes.status === 200 && initRes.headers.get('Content-Type') === 'application/json'
    && init.result?.serverInfo?.name === 'appcommons' && init.result.serverInfo.version === pkg.version && init.result.protocolVersion === '2025-06-18', JSON.stringify(init).slice(0, 200));
  check('initialize: инструкции про ссылки вместо скачивания', /get_download_links/.test(init.result?.instructions) && !/download_app/.test(init.result?.instructions));
  const note = await post({ jsonrpc: '2.0', method: 'notifications/initialized' });
  check('уведомление: 202 без тела', note.status === 202 && (await note.text()) === '');
  check('адрес без /mcp тоже принимает POST', (await (await post({ jsonrpc: '2.0', id: 'x', method: 'ping' }, '/')).json()).result !== undefined);

  const listed = (await rpc('tools/list')).result.tools;
  const names = listed.map(t => t.name);
  check('tools/list: у каждого инструмента annotations.title и все три подсказки', listed.every(t => t.title && t.annotations?.title === t.title && t.annotations.readOnlyHint === true && t.annotations.destructiveHint === false && t.annotations.openWorldHint === true));
  check('tools/list: описания не ссылаются на другие инструменты', listed.every(t => !listed.some(o => o !== t && new RegExp(`\\b${o.name}\\b`).test(t.description))), listed.map(t => t.name).join(','));
  check('tools/list: общие инструменты, ссылки, search и fetch', ['search_apps', 'find_alternative', 'get_app', 'recent_updates', 'list_collections', 'get_download_links', 'search', 'fetch', 'voting_now', 'check_submission', 'feedback_link', 'app_requests'].every(n => names.includes(n)), names.join(','));
  check('tools/list: download_app нет', !names.includes('download_app'));
  const voting = await tool('voting_now', {});
  let sub = await tool('check_submission', { repo: 'good/app' });
  check('check_submission: запрос к GitHub с токеном воркера', sub.structuredContent?.ready === true, JSON.stringify(sub).slice(0, 300));
  sub = await tool('check_submission', { repo: 'expired/app' });
  check('check_submission: токен отвергнут — проверка без него', sub.structuredContent?.ready === true, JSON.stringify(sub).slice(0, 300));
  check('voting_now: правила голосования из rules.json', voting.structuredContent?.rules?.voterMinAgeDays === 90 && /equal terms/.test(voting.structuredContent.howToVote), JSON.stringify(voting).slice(0, 300));

  const alt = await tool('find_alternative', { product: 'Photoshop' });
  check('find_alternative: замена Photoshop', alt.structuredContent.apps.length > 0 && alt.structuredContent.apps.every(a => a.replaces.some(r => /photoshop/i.test(r))), alt.content[0].text.slice(0, 200));
  check('ответы без «для этого компьютера»', !/this computer/.test(alt.content[0].text) && alt.structuredContent.apps.every(a => a.downloadForThisComputer === false));

  const withFiles = data.apps.find(a => a.id !== 'neovim' && Object.keys(a.downloads || {}).length >= 2);
  const all = await tool('get_download_links', { app: withFiles.id });
  check(`get_download_links: по файлу на систему (${withFiles.id})`, all.structuredContent.links.length === Object.keys(withFiles.downloads).length
    && all.structuredContent.links.every(l => l.url.startsWith(`https://github.com/${withFiles.repo}/releases/download/`) && l.install), all.content[0].text.slice(0, 300));
  const os = Object.keys(withFiles.downloads)[0];
  const one = await tool('get_download_links', { app: withFiles.name, platform: os });
  check('get_download_links: одна система', one.structuredContent.links.length === 1 && one.structuredContent.links[0].platform === os);
  check('инструкции: весь каталог «AS IS»', /"AS IS"/.test(init.result?.instructions) && /not responsible/.test(init.result.instructions));
  check('get_download_links: дисклеймер в тексте и в данных', /third-party software/.test(one.content[0].text) && /"AS IS"/.test(one.structuredContent.disclaimer));
  check('get_download_links: просьба об отклике', /feedback_link prepares the report/.test(one.content[0].text), one.content[0].text.slice(-600));
  check('get_download_links: SHA-256 в тексте', one.structuredContent.links[0].sha256 ? one.content[0].text.includes(one.structuredContent.links[0].sha256) : true);
  const winApp = data.apps.find(a => a.id !== 'neovim' && a.downloads?.win && a.downloads?.mac);
  for (const [short, names] of [['win', ['windows', 'Windows', 'win32']], ['mac', ['macos', 'macOS', 'darwin']]]) {
    const want = JSON.stringify(await tool('get_download_links', { app: winApp.id, platform: short }));
    const got = await Promise.all(names.map(async platform => JSON.stringify(await tool('get_download_links', { app: winApp.id, platform }))));
    check(`get_download_links: ${names.join(', ')} — то же, что ${short}`, want.includes('sha256') && got.every(g => g === want), got.join('\n').slice(0, 400));
  }
  const noOs = await tool('get_download_links', { app: winApp.id, platform: 'ios' });
  check('get_download_links: чужая система — ошибка со списком, а не «файла нет»', noOs.isError === true && /one of: mac, win, linux, android/.test(noOs.content[0].text), noOs.content[0].text);
  const linux = await tool('get_download_links', { app: flat.id, platform: 'linux' });
  check('get_download_links: команда менеджера пакетов для своей системы', linux.content[0].text.includes('flatpak install flathub org.test.App') && linux.structuredContent.install.length === 1, linux.content[0].text.slice(-700));
  const mac = await tool('get_download_links', { app: flat.id, platform: 'mac' });
  check('get_download_links: чужой системе команда не показывается', !mac.content[0].text.includes('flatpak') && mac.structuredContent.install.length === 0);
  const bad = await tool('get_download_links', { app: 'neovim' });
  check('get_download_links: чужой адрес не отдаёт', bad.structuredContent.links.length === 0 && !bad.content[0].text.includes('evil.example'), bad.content[0].text);
  check('get_download_links: неизвестное приложение — ошибка', (await tool('get_download_links', { app: 'qqqxyzw' })).isError === true);

  const found = JSON.parse((await tool('search', { query: 'notion' })).content[0].text);
  check('search: формат ChatGPT', Array.isArray(found.results) && found.results.length > 0 && found.results.every(r => r.id && r.title && r.url?.startsWith('http')), JSON.stringify(found).slice(0, 200));
  const doc = JSON.parse((await tool('fetch', { id: found.results[0].id })).content[0].text);
  check('fetch: формат ChatGPT', doc.id === found.results[0].id && doc.title && doc.text.includes(doc.title) && doc.url, JSON.stringify(doc).slice(0, 200));

  const unknown = await rpc('tools/call', { name: 'rm_rf', arguments: {} });
  check('неизвестный инструмент: ошибка JSON-RPC', unknown.error?.code === -32602);
  const broken = await post('{not json');
  check('битый JSON: 400 и Parse error', broken.status === 400 && (await broken.json()).error?.code === -32700);
  const big = await post(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping', params: { pad: 'x'.repeat(300 * 1024) } }));
  check('слишком большой запрос: 413', big.status === 413);
  const batch = await (await post([{ jsonrpc: '2.0', id: 'a', method: 'ping' }, { jsonrpc: '2.0', method: 'notifications/initialized' }, { jsonrpc: '2.0', id: 'b', method: 'tools/list' }])).json();
  check('пакет запросов: ответы только на запросы', Array.isArray(batch) && batch.map(x => x.id).join() === 'a,b');
} finally {
  site.close();
  rmSync(TMP, { recursive: true, force: true });
}

console.log(failures ? `\nОшибок: ${failures}` : '\nВсе проверки пройдены');
process.exit(failures ? 1 : 0);

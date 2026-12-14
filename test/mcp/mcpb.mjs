// Проверка расширения для Claude Desktop (scripts/build-mcpb.mjs): архив собирается одинаково,
// манифест по спецификации MCPB, а сервер из распакованного архива отвечает так же, как из репозитория.
//   npm test
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const REPO = new URL('../../', import.meta.url).pathname;
const TMP = mkdtempSync(join(tmpdir(), 'appcommons-mcpb-test-'));
const pkg = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8'));
let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${ok || !detail ? '' : `  → ${detail}`}`);
  if (!ok) failures++;
};

const build = () => /SHA-256 ([0-9a-f]{64})/.exec(execFileSync('node', [join(REPO, 'scripts/build-mcpb.mjs')], { encoding: 'utf8' }))[1];
const first = build();
check('одинаковый код — одинаковый архив', build() === first);
const file = join(REPO, 'dist', `appcommons-${pkg.version}.mcpb`);
execFileSync('unzip', ['-q', file, '-d', join(TMP, 'x')]);
const manifest = JSON.parse(readFileSync(join(TMP, 'x/manifest.json'), 'utf8'));
check('манифест: обязательные поля', manifest.manifest_version === '0.3' && manifest.name && manifest.version === pkg.version && manifest.description && manifest.author?.name && manifest.server?.type === 'node');
check('манифест: точка входа в архиве', manifest.server.mcp_config.args[0] === '${__dirname}/' + manifest.server.entry_point);
check('манифест: инструменты сервера, включая download_app', ['search_apps', 'find_alternative', 'get_app', 'download_app'].every(n => manifest.tools.some(t => t.name === n && t.description)));
check('манифест: значок на месте', readFileSync(join(TMP, 'x', manifest.icon)).subarray(1, 4).toString() === 'PNG');

// Сервер из распакованного архива на настоящем apps.json из сборки сайта
execFileSync('node', [join(REPO, 'scripts/build-site.mjs'), join(TMP, 'site')], { stdio: 'ignore' });
const server = spawn('node', [join(TMP, 'x', manifest.server.entry_point)], { env: { ...process.env, APPCOMMONS_DATA: join(TMP, 'site/apps.json') }, stdio: ['pipe', 'pipe', 'ignore'] });
const replies = new Map();
let buffer = '';
server.stdout.on('data', chunk => {
  buffer += chunk;
  for (let i; (i = buffer.indexOf('\n')) >= 0;) {
    const msg = JSON.parse(buffer.slice(0, i));
    buffer = buffer.slice(i + 1);
    replies.get(msg.id)?.(msg);
  }
});
let id = 0;
const call = (method, params) => new Promise(ok => { replies.set(++id, ok); server.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`); });
const init = await call('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
check('сервер из архива: initialize', init.result?.serverInfo?.name === 'appcommons');
const found = await call('tools/call', { name: 'find_alternative', arguments: { product: 'Photoshop' } });
check('сервер из архива: замена Photoshop', found.result?.structuredContent?.apps?.length > 0, JSON.stringify(found).slice(0, 300));
server.kill();
rmSync(TMP, { recursive: true, force: true });

if (failures) {
  console.log(`\nНе пройдено: ${failures}`);
  process.exit(1);
}
console.log('\nВсе проверки пройдены');

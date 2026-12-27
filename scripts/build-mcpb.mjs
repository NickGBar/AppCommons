#!/usr/bin/env node
// Расширение для Claude Desktop: MCP-сервер AppCommons одним файлом .mcpb (MCP Bundle, бывший .dxt).
// Пользователь открывает файл, Claude Desktop показывает описание и инструменты и ставит сервер в один клик.
// Node.js отдельно ставить не нужно: Claude Desktop запускает сервер своим. Зависимостей у сервера нет.
//
//   node scripts/build-mcpb.mjs                     собрать dist/appcommons-<версия>.mcpb
//   node scripts/build-mcpb.mjs --server-json URL   ещё и добавить пакет mcpb в server.json: URL файла в релизе
//                                                   на GitHub и его SHA-256 (так делает workflow выпуска)
//
// Формат: github.com/modelcontextprotocol/mcpb (MANIFEST.md). Описания инструментов берутся у самого сервера
// через tools/list, поэтому совпадают с тем, что увидит Claude.

import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
const FILES = ['mcp.mjs', 'mcp-core.mjs', 'mcp-package.mjs', 'request-text.mjs', 'pick-file.mjs'];
const SITE = pkg.homepage;

// Инструменты прямо у сервера: tools/list не ходит в сеть
async function listTools() {
  const server = spawn(process.execPath, [join(ROOT, 'scripts/mcp.mjs')], { stdio: ['pipe', 'pipe', 'ignore'] });
  const answer = new Promise((ok, fail) => {
    let buffer = '';
    server.stdout.on('data', chunk => {
      buffer += chunk;
      for (const line of buffer.split('\n').slice(0, -1)) {
        const msg = JSON.parse(line);
        if (msg.id === 2) ok(msg.result.tools);
      }
      buffer = buffer.slice(buffer.lastIndexOf('\n') + 1);
    });
    server.on('exit', () => fail(new Error('MCP-сервер завершился раньше ответа')));
  });
  const send = msg => server.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...msg })}\n`);
  send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'build-mcpb', version: '1' } } });
  send({ method: 'notifications/initialized' });
  send({ id: 2, method: 'tools/list' });
  try {
    return await answer;
  } finally {
    server.kill();
  }
}

const tools = await listTools();
const manifest = {
  manifest_version: '0.3',
  name: 'appcommons',
  display_name: 'AppCommons',
  version: pkg.version,
  description: 'Find free, open-source replacements for paid apps and download verified installers (SHA-256).',
  long_description: [
    `AppCommons is a free catalog of open-source apps with no ads, trackers or subscriptions: ${SITE}`,
    '',
    'Ask Claude for a free alternative to Photoshop, Notion or Microsoft Office, a password manager or a local AI app. Claude searches the catalog, explains the options and gives the one-line install command for Homebrew, winget, Scoop or Flathub. It can also download the right installer for this computer straight from the app\'s GitHub release and check its SHA-256.',
    '',
    'Nothing is installed or run automatically: the user installs the app. Every app in the catalog is third-party software made by its own authors; AppCommons provides the information and links "AS IS", without warranty.',
  ].join('\n'),
  author: { name: 'NickGBar', url: 'https://github.com/NickGBar' },
  repository: { type: 'git', url: 'https://github.com/NickGBar/AppCommons' },
  homepage: SITE,
  documentation: 'https://github.com/NickGBar/AppCommons#for-ai-agents-mcp',
  support: 'https://github.com/NickGBar/AppCommons/issues',
  icon: 'icon.png',
  server: {
    type: 'node',
    entry_point: 'server/mcp.mjs',
    mcp_config: { command: 'node', args: ['${__dirname}/server/mcp.mjs'], env: {} },
  },
  tools: tools.map(t => ({ name: t.name, description: t.description })),
  tools_generated: false,
  keywords: ['open source', 'free software', 'alternatives', 'apps', 'download', 'homebrew', 'winget', 'flathub'],
  license: pkg.license,
  privacy_policies: [new URL('privacy/', pkg.homepage.replace(/\/?$/, '/')).href],
  compatibility: {
    platforms: ['darwin', 'win32', 'linux'],
    runtimes: { node: pkg.engines?.node || '>=22.9.0' },
  },
};

// Сборка во временной папке: манифест, значок и три файла сервера. Время файлов одно и то же,
// чтобы одинаковый код давал одинаковый архив.
const dir = mkdtempSync(join(tmpdir(), 'appcommons-mcpb-'));
const out = join(ROOT, 'dist', `appcommons-${pkg.version}.mcpb`);
try {
  mkdirSync(join(dir, 'server'));
  for (const file of FILES) cpSync(join(ROOT, 'scripts', file), join(dir, 'server', file));
  cpSync(join(ROOT, 'media/icon.png'), join(dir, 'icon.png'));
  // package.json по спецификации MCPB: имя и версия пакета, зависимостей нет
  writeFileSync(join(dir, 'package.json'), `${JSON.stringify({ name: pkg.name, version: pkg.version, type: 'module', private: true }, null, 2)}\n`);
  writeFileSync(join(dir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  const stamp = new Date('2026-01-01T00:00:00Z');
  for (const file of ['manifest.json', 'package.json', 'icon.png', 'server', ...FILES.map(f => `server/${f}`)]) utimesSync(join(dir, file), stamp, stamp);
  mkdirSync(join(ROOT, 'dist'), { recursive: true });
  rmSync(out, { force: true });
  execFileSync('zip', ['-X', '-q', '-9', '-r', out, 'manifest.json', 'package.json', 'icon.png', 'server'], { cwd: dir, env: { ...process.env, TZ: 'UTC' } });
} finally {
  rmSync(dir, { recursive: true, force: true });
}
const sha256 = createHash('sha256').update(readFileSync(out)).digest('hex');
console.log(`${out}\nSHA-256 ${sha256}\nИнструментов: ${tools.length}`);

// Пакет mcpb в server.json: реестр MCP требует прямой адрес файла и его SHA-256
const at = process.argv.indexOf('--server-json');
if (at > 0) {
  const url = process.argv[at + 1];
  if (!/^https:\/\/github\.com\/[^/]+\/[^/]+\/releases\/download\/[^/]+\/[^/]+\.mcpb$/.test(url || '')) throw new Error('--server-json: нужен адрес файла .mcpb в релизе на GitHub');
  const file = join(ROOT, 'server.json');
  const server = JSON.parse(readFileSync(file, 'utf8'));
  server.packages = [
    ...server.packages.filter(p => p.registryType !== 'mcpb'),
    { registryType: 'mcpb', identifier: url, version: pkg.version, fileSha256: sha256, transport: { type: 'stdio' } },
  ];
  writeFileSync(file, `${JSON.stringify(server, null, 2)}\n`);
  console.log(`server.json: добавлен пакет mcpb ${url}`);
}

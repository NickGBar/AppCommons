// Что MCP-сервер может делать на компьютере: читаем файлы опубликованного пакета и ищем в них запуск программ,
// запись файлов, выход в сеть и пометки автора у инструментов (destructiveHint, readOnlyHint из протокола MCP).
//
// Чужой код не запускается и не ложится на диск: архив разбирается в памяти, а его контрольная сумма сверяется
// с той, что записана в каталоге. Это не проверка безопасности. Поэтому каталог показывает только найденное и никогда
// не пишет «только чтение» или «безопасно»: пометки авторов неполные, а часть кода лежит в зависимостях.
//
//   node scripts/mcp-access.mjs npm:@upstash/context7-mcp    проверить пакет вручную

import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { ACCESS } from './mcp-core.mjs';
import { NPM_NAME, PYPI_NAME, VERSION, parsePackage } from './mcp-package.mjs';

const NPM = (process.env.APPCOMMONS_NPM_URL || 'https://registry.npmjs.org').replace(/\/+$/, '');
const PYPI = (process.env.APPCOMMONS_PYPI_URL || 'https://pypi.org').replace(/\/+$/, '');
const FILES = (process.env.APPCOMMONS_PYPI_FILES_URL || 'https://files.pythonhosted.org').replace(/\/+$/, '');
const UA = { 'User-Agent': 'appcommons-robot' };
const MAX_ARCHIVE = 30e6;
const MAX_UNPACKED = 250e6;
const MAX_SOURCE = 40e6;

// Повторы ограничены: на вход идёт чужой текст в мегабайты, и поиск не должен на нём застрять
const flag = (names, values) => new RegExp(`\\b(?:${names})["']?\\s{0,20}[:=]\\s{0,20}(?:${values})(?![\\w])`);
const jsImport = names => new RegExp(`(?:from|require\\(|import\\(|import)\\s{0,5}["'](?:node:)?(?:${names})["'/]`);
const pyImport = names => new RegExp(`^[ \\t]{0,40}(?:import|from) (?:${names})(?![\\w])`, 'm');
const SIGNS = {
  commands: [jsImport('child_process|execa|cross-spawn|node-pty|zx'), /\b(?:Bun\.spawn|Deno\.Command)\b/, pyImport('subprocess|pexpect|sh'), /\bos\.(?:system|popen|exec[lv]\w{0,3}|spawn\w{1,4})\(/, /\basyncio\.create_subprocess_/],
  // Имя с пробелом и словом после него или с «'s» — это рассказ в комментарии. Сами комментарии не вырезаем: так можно было бы
  // спрятать настоящий код. outputFile бывает и просто настройкой, поэтому нужен вызов или импорт из fs-extra
  files: [/\b(?:writeFile|writeFileSync|appendFile|appendFileSync|createWriteStream)\b(?!['’]s\b|[ \t]{1,5}(?!as\b)[a-z])/, /\boutput(?:File|Json)(?:Sync)?\s{0,3}\(/,
    /\{[^{}]{0,300}\boutput(?:File|Json)(?:Sync)?\b[^{}]{0,300}\}\s{0,5}(?:from\s{0,5}|=\s{0,5}require\()["']fs-extra["']/, /\.write_(?:text|bytes)\(/, /\bopen(?:Sync)?\([^()\n]{1,200},\s{0,5}(?:mode\s{0,5}=\s{0,5})?["'](?:[wax][bx]?\+?b?|r\+b?|rb\+)["']/],
  network: [/\bfetch\(/, /\bnew WebSocket(?:Server)?\(/, jsImport('axios|undici|got|ky|ofetch|superagent|cross-fetch|node-fetch|ws|https?|http2|net|tls|dgram|socket\\.io-client'),
    pyImport('requests|httpx\\w{0,3}|aiohttp|urllib3|urllib\\.request|http\\.client|websockets?|socket|curl_cffi|pycurl'), /\burllib\.request\b/, /\.(?:AsyncClient|ClientSession)\(/, /\.(?:get|post)\(\s{0,20}f?["']https?:/],
  destructive: [flag('destructiveHint|destructive_hint', 'true|True|!0')],
  changes: [flag('readOnlyHint|read_only_hint', 'false|False|!1')],
};
// По чему видно, что инструменты описаны в самом пакете, а не в зависимости или отдельной программе
const TOOLS = [/\.(?:registerTool|addTool|tool)\(/, /@\w{1,40}\.tool\b/, /\binputSchema["']?\s{0,5}[:=]/, /\bTool\(/, flag('readOnlyHint|read_only_hint', 'true|True|!0')];

const SOURCE = /\.(?:[cm]?js|ts|py)$/i;
const SKIP = /(?:^|\/)(?:node_modules|tests?|__tests__|spec|examples?|docs?|benchmarks?|scripts)\/|\.d\.ts$|\.(?:test|spec)\.\w+$|(?:^|\/)(?:test_[^/]*|conftest|setup)\.py$/i;

// Файлы из tar: имя и содержимое. Длинные имена бывают в записях pax (x) и GNU (L)
export function* untar(buf) {
  const text = (from, to) => buf.toString('utf8', from, to).replace(/\0[\s\S]*$/, '');
  let long = '';
  for (let i = 0; i + 512 <= buf.length;) {
    const size = parseInt(text(i + 124, i + 136).trim() || '0', 8);
    if (!text(i, i + 100) || !(size >= 0)) return;
    const type = buf[i + 156] ? String.fromCharCode(buf[i + 156]) : '0';
    const data = buf.subarray(i + 512, i + 512 + size);
    if (type === 'x') long = /(?:^|\n)\d+ path=([^\n]*)\n/.exec(data.toString('utf8'))?.[1] || '';
    else if (type === 'L') long = data.toString('utf8').replace(/\0[\s\S]*$/, '');
    else {
      const prefix = text(i + 345, i + 500);
      if (type === '0') yield { name: long || (prefix ? `${prefix}/` : '') + text(i, i + 100), data };
      long = '';
    }
    i += 512 + Math.ceil(size / 512) * 512;
  }
}

// Что найдено в архиве пакета. unknown — инструменты в нём не описаны, основной код где-то ещё
export function scanArchive(archive) {
  const found = new Set();
  let tools = false;
  let read = 0;
  for (const { name, data } of untar(gunzipSync(archive, { maxOutputLength: MAX_UNPACKED }))) {
    // Верхняя папка архива (package/ или имя-версия/) к делу не относится
    const path = name.replace(/^[^/]*\//, '');
    if (!SOURCE.test(path) || SKIP.test(path)) continue;
    read += data.length;
    if (read > MAX_SOURCE) break;
    const text = data.toString('utf8');
    for (const [key, signs] of Object.entries(SIGNS)) if (!found.has(key) && signs.some(re => re.test(text))) found.add(key);
    tools ||= TOOLS.some(re => re.test(text));
  }
  return { found: ACCESS.filter(key => found.has(key)), ...(!tools && { unknown: true }) };
}

async function json(url) {
  const res = await fetch(url, { headers: { ...UA, Accept: 'application/json' }, signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}

async function download(url) {
  const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(60000) });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const parts = [];
  let size = 0;
  for await (const part of res.body) {
    size += part.length;
    if (size > MAX_ARCHIVE) return null;
    parts.push(part);
  }
  return Buffer.concat(parts);
}

// { version, found, unknown? } для пакета точной версии. Сбой сети — ошибка: робот попробует в следующий раз.
export async function readAccess({ registry, package: name, version, integrity, sha256 }) {
  const unknown = { version, found: [], unknown: true };
  if (!VERSION.test(version || '') || !(registry === 'npm' ? NPM_NAME : PYPI_NAME).test(name || '')) return unknown;
  let url;
  let algorithm = 'sha256';
  let sum = sha256;
  if (registry === 'npm') {
    url = (await json(`${NPM}/${name.replace('/', '%2F')}/${version}`)).dist?.tarball;
    algorithm = 'sha512';
    sum = integrity && Buffer.from(integrity.slice('sha512-'.length), 'base64').toString('hex');
  } else {
    const files = (await json(`${PYPI}/pypi/${encodeURIComponent(name)}/${encodeURIComponent(version)}/json`)).urls || [];
    url = files.find(f => f.packagetype === 'sdist' && /\.tar\.gz$/.test(f.filename || f.url))?.url;
  }
  // Архив берём только у самого реестра и только с известной контрольной суммой
  if (!sum || !url?.startsWith(`${registry === 'npm' ? NPM : FILES}/`)) return unknown;
  const archive = await download(url);
  if (!archive) return unknown;
  if (createHash(algorithm).update(archive).digest('hex') !== sum) {
    console.warn(`${registry}:${name} ${version}: контрольная сумма архива не совпала с каталогом`);
    return unknown;
  }
  try {
    return { version, ...scanArchive(archive) };
  } catch (error) {
    console.warn(`${registry}:${name} ${version}: архив не прочитан: ${error.message}`);
    return unknown;
  }
}

// Возможности одним списком. unknown здесь тоже возможность: код, которого не видно в пакете
export const accessKeys = access => [...access.found, ...(access.unknown ? ['unknown'] : [])];
// Для задач на голосовании, на английском
const KEY_TEXT = {
  commands: 'runs other programs', destructive: 'has tools marked destructive', changes: 'has tools marked as changing data',
  files: 'writes files', network: 'uses the network', unknown: 'has code the package files don\'t show',
};
export const accessText = keys => keys.map(key => KEY_TEXT[key]).filter(Boolean).join(', ');

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const { packageFacts } = await import('./mcp-package.mjs');
  for (const arg of process.argv.slice(2)) {
    const pkg = parsePackage(arg);
    const facts = pkg && await packageFacts(pkg, 'any/repo').catch(e => ({ error: e.message }));
    console.log(arg, facts?.version ? JSON.stringify(await readAccess(facts).catch(e => e.message)) : facts?.error || 'не найден');
  }
}

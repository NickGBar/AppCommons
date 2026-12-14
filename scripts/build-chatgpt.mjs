#!/usr/bin/env node
// Пакет для каталога приложений ChatGPT (platform.openai.com/plugins → Upload plugin): ZIP с манифестом
// plugin.json, mcp.json с адресом удалённого сервера, навыком для первого запуска и логотипом.
//
//   node scripts/build-chatgpt.mjs            проверить chatgpt/ и собрать dist/appcommons-chatgpt-<версия>.zip
//   node scripts/build-chatgpt.mjs --check    только проверить, без архива (так делает npm test)
//
// Источник — папка chatgpt/. Версия берётся из package.json, логотип — media/icon.png.
// Скрипт сверяет пакет с правилами OpenAI (developers.openai.com/plugins/deploy/submission): длины полей,
// 5 положительных и 3 отрицательных теста, адреса HTTPS, а ещё что инструменты из тестов есть у удалённого сервера.
// Ссылку на видео с демонстрацией (review.demo_recording_url) OpenAI требует, её нужно вписать перед отправкой.

import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import worker from '../worker/index.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SRC = join(ROOT, 'chatgpt');
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
const CHECK_ONLY = process.argv.includes('--check');

const plugin = JSON.parse(readFileSync(join(SRC, 'plugin.json'), 'utf8'));
const mcp = JSON.parse(readFileSync(join(SRC, 'mcp.json'), 'utf8'));
const openai = plugin.extensions?.['com.openai'] || {};
const ui = openai.interface || {};
const review = openai.review || {};

// Инструменты удалённого сервера: обработчик воркера вызывается напрямую, tools/list не ходит в сеть
const answer = await worker.fetch(new Request('https://local/mcp', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
}), { APPCOMMONS_URL: pkg.homepage });
const TOOLS = new Set((await answer.json()).result.tools.map(t => t.name));

const problems = [];
const need = (ok, text) => { if (!ok) problems.push(text); };
const maxLen = (value, max, name) => need(typeof value === 'string' && value.length > 0 && value.length <= max, `${name}: нужно от 1 до ${max} символов, сейчас ${value?.length ?? 0}`);
const https = (value, name) => need(/^https:\/\/[^\s@]+$/.test(value || '') && value.length <= 1024, `${name}: нужен адрес https:// до 1024 символов`);

need(/^[a-z0-9]+(-[a-z0-9]+)*$/.test(plugin.name) && plugin.name.length <= 64, 'name: строчные буквы, цифры и одиночные дефисы, до 64 символов');
maxLen(plugin.description, 4000, 'description');
maxLen(ui.displayName, 30, 'interface.displayName');
maxLen(ui.shortDescription, 30, 'interface.shortDescription');
maxLen(ui.longDescription, 4000, 'interface.longDescription');
maxLen(ui.developerName, 80, 'interface.developerName');
maxLen(ui.category, 80, 'interface.category');
need(Array.isArray(ui.capabilities) && ui.capabilities.length <= 20 && ui.capabilities.every(c => c.length <= 120), 'interface.capabilities: до 20 строк по 120 символов');
for (const key of ['websiteURL', 'supportURL', 'privacyPolicyURL', 'termsOfServiceURL']) https(ui[key], `interface.${key}`);
const prompts = [].concat(ui.defaultPrompt || []);
need(prompts.length >= 1 && prompts.length <= 3 && new Set(prompts).size === prompts.length && prompts.every(p => p.length <= 128), 'interface.defaultPrompt: 1–3 разные строки по 128 символов');
for (const key of ['brandColor', 'brandColorDark']) need(/^#[0-9A-Fa-f]{6}$/.test(ui[key] || ''), `interface.${key}: цвет #RRGGBB`);
need(ui.logo === './assets/logo.png' && ui.composerIcon === './assets/logo.png', 'interface.logo и composerIcon: ./assets/logo.png (его кладёт сюда скрипт)');
need(openai.onboardingSkill && readFileSync(join(SRC, openai.onboardingSkill), 'utf8').startsWith('---\nname: '), 'onboardingSkill: путь к SKILL.md с name и description');

const positive = review.test_cases?.positive || [];
const negative = review.test_cases?.negative || [];
need(positive.length === 5, `review.test_cases.positive: нужно 5, сейчас ${positive.length}`);
need(negative.length === 3, `review.test_cases.negative: нужно 3, сейчас ${negative.length}`);
for (const [i, c] of positive.entries()) {
  need(c.description && c.prompt && c.expected_behavior && c.description.length <= 4000, `positive[${i}]: нужны description, prompt и expected_behavior`);
  const used = String(c.tools_triggered || '').split(',').map(s => s.trim()).filter(Boolean);
  need(used.length && used.every(t => TOOLS.has(t)), `positive[${i}].tools_triggered: таких инструментов нет у сервера: ${used.filter(t => !TOOLS.has(t)).join(', ') || '(пусто)'}`);
}
for (const [i, c] of negative.entries()) need(c.description && c.prompt, `negative[${i}]: нужны description и prompt`);

const servers = Object.values(mcp.mcpServers || {});
need(servers.length === 1, 'mcp.json: ровно один сервер');
need(servers[0]?.url === 'https://appcommons-mcp.nickgbar.workers.dev/mcp' && servers[0]?.type === 'streamable-http', 'mcp.json: адрес удалённого сервера и streamable-http');
need(servers[0]?.extensions?.['com.openai']?.auth?.type === 'none', 'mcp.json: auth.type "none" (сервер без входа)');

if (problems.length) {
  console.error(`Пакет для ChatGPT не прошёл проверку:\n- ${problems.join('\n- ')}`);
  process.exit(1);
}
const noVideo = !/^https:\/\//.test(review.demo_recording_url || '');
if (CHECK_ONLY) {
  console.log(`Пакет для ChatGPT в порядке: ${positive.length}+${negative.length} тестов, инструменты есть у сервера${noVideo ? ' (ссылки на видео пока нет)' : ''}`);
  process.exit(0);
}

// Сборка: копия chatgpt/ с версией из package.json и логотипом, одинаковые даты файлов — одинаковый архив
const work = mkdtempSync(join(tmpdir(), 'appcommons-chatgpt-'));
try {
  const dir = join(work, 'appcommons');
  cpSync(SRC, dir, { recursive: true });
  const packed = structuredClone({ ...plugin, version: pkg.version });
  if (noVideo) delete packed.extensions['com.openai'].review.demo_recording_url; // пустую ссылку не отправляем
  writeFileSync(join(dir, 'plugin.json'), `${JSON.stringify(packed, null, 2)}\n`);
  mkdirSync(join(dir, 'assets'), { recursive: true });
  cpSync(join(ROOT, 'media/icon.png'), join(dir, 'assets/logo.png'));
  const fixed = new Date('2026-01-01T00:00:00Z');
  const files = execFileSync('find', ['.', '-type', 'f'], { cwd: dir, encoding: 'utf8' }).trim().split('\n').sort();
  for (const file of files) utimesSync(join(dir, file), fixed, fixed);
  mkdirSync(join(ROOT, 'dist'), { recursive: true });
  const out = join(ROOT, 'dist', `appcommons-chatgpt-${pkg.version}.zip`);
  rmSync(out, { force: true });
  execFileSync('zip', ['-X', '-9', '-q', out, ...files.map(f => f.replace(/^\.\//, ''))], { cwd: dir });
  console.log(`${out}\n${files.length} файлов, версия ${pkg.version}`);
  if (noVideo) console.log('Перед отправкой впишите в chatgpt/plugin.json ссылку на видео: review.demo_recording_url');
} finally {
  rmSync(work, { recursive: true, force: true });
}

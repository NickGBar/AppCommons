// Сценарий проверки робота: несколько проходов со сдвигом времени и проверками после каждого.
// Робот работает с копией сайта во временной папке и с поддельным GitHub API (mock.mjs), настоящий GitHub не нужен.
//   npm test
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateRawSync, gunzipSync, gzipSync } from 'node:zlib';
import { scanArchive } from '../../scripts/mcp-access.mjs';
import { pypiFile } from '../../scripts/mcp-package.mjs';
import { FORM_LABELS } from '../../scripts/robot-i18n.mjs';

const DIR = new URL('.', import.meta.url).pathname;
const REPO = new URL('../../', import.meta.url).pathname;
const PORT = Number(process.env.MOCK_PORT || 3141);
const M = `http://localhost:${PORT}`;
process.env.T0 ||= '2026-10-22T12:00:00Z';
// Каталоги Homebrew, winget, Scoop и Flathub — внешние сайты: робот в тестах их не трогает, а packages.mjs проверяется отдельно
process.env.APPCOMMONS_PACKAGES = 'off';
const T0 = Date.parse(process.env.T0);

// Копия сайта: робот пишет catalog.json рядом со своим index.html, настоящий каталог не трогаем
const SITE = mkdtempSync(join(tmpdir(), 'appcommons-robot-'));
for (const file of ['index.html', 'rules.json', 'scripts', 'locales']) cpSync(join(REPO, file), join(SITE, file), { recursive: true });
writeFileSync(join(SITE, 'catalog.json'), '{ "version": 1, "sandbox": [] }\n');
// Сценарий считает голоса и дни по своим порогам и не зависит от текущих значений в rules.json
const realRules = JSON.parse(readFileSync(join(REPO, 'rules.json'), 'utf8'));
const testRules = structuredClone(realRules);
testRules.repo.minAgeDays = 30;
Object.assign(testRules.voting, { days: 7, votesNeeded: 10 });
writeFileSync(join(SITE, 'rules.json'), JSON.stringify(testRules));

const mock = spawn('node', [`${DIR}mock.mjs`], { env: { ...process.env, MOCK_PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((resolve, reject) => {
  mock.stdout.once('data', resolve);
  mock.once('exit', code => reject(new Error(`mock.mjs завершился с кодом ${code}`)));
});
// Если робот упадёт посреди сценария, мок не должен остаться висеть
process.on('exit', () => mock.kill());
const finish = code => { mock.kill(); rmSync(SITE, { recursive: true, force: true }); process.exit(code); };
const at = hours => new Date(T0 + hours * 3600e3).toISOString();
let failures = 0;
let FILES_SUM = '';

const scoutRun = (now, script = 'scout') => {
  const out = execFileSync('node', [`${SITE}/scripts/${script}.mjs`], {
    env: { ...process.env, ROBOT_NOW: now, GITHUB_API_URL: M, GITHUB_TOKEN: 'test', GITHUB_REPOSITORY: 'NickGBar/AppCommons', APPCOMMONS_REGISTRY_URL: M, APPCOMMONS_NPM_URL: `${M}/npm`, APPCOMMONS_PYPI_URL: `${M}/pypi` },
    encoding: 'utf8',
  });
  console.log(out.trim().split('\n').map(l => `    | ${l}`).join('\n'));
};
const tick = (now, extra = {}) => {
  const out = execFileSync('node', [`${SITE}/scripts/robot.mjs`], {
    env: { ...process.env, ROBOT_NOW: now, GITHUB_API_URL: M, GITHUB_TOKEN: 'test', GITHUB_REPOSITORY: 'NickGBar/AppCommons', APPCOMMONS_NPM_URL: `${M}/npm`, APPCOMMONS_PYPI_URL: `${M}/pypi`, ...extra },
    encoding: 'utf8',
  });
  console.log(out.trim().split('\n').map(l => `    | ${l}`).join('\n'));
};
const state = async () => (await fetch(`${M}/__state`)).json();
const post = (path, body) => fetch(`${M}${path}`, { method: 'POST', body: JSON.stringify(body) });
const catalog = () => JSON.parse(readFileSync(`${SITE}/catalog.json`, 'utf8'));
const labels = (s, n) => s.issues.find(i => i.number === n).labels.map(l => l.name).sort().join(',');
const robotText = (s, n) => (s.comments[n] || []).filter(c => c.user.login === 'github-actions[bot]').map(c => c.body).join('\n');
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${ok || !detail ? '' : `  → ${detail}`}`);
  if (!ok) failures++;
};

console.log('== Проход 1: новые заявки и жалобы');
tick(at(0));
let s = await state();
let c = catalog();
check('метки созданы', ['submission', 'candidate', 'invalid', 'accepted', 'rejected', 'blocked', 'report'].every(l => s.labels.includes(l)), s.labels.join(','));
check('#1 прошла проверку', labels(s, 1) === 'candidate,submission' && robotText(s, 1).includes('✅'), labels(s, 1));
check('#2 отклонена с причинами', labels(s, 2) === 'invalid,submission' && ['Название должно', 'Категория должна', 'три подтверждения', 'не меньше 30 дней', 'нет ни одного релиза', 'не указана лицензия'].every(t => robotText(s, 2).includes(t)), robotText(s, 2));
check('#3 без метки опознана как заявка', labels(s, 3) === 'candidate,submission', labels(s, 3));
check('#4 без метки опознана как жалоба', labels(s, 4) === 'report', labels(s, 4));
check('#7 обычный вопрос не тронут', labels(s, 7) === '' && !robotText(s, 7));
check('#8 поддельный маркер не помешал', labels(s, 8) === 'candidate,submission' && (s.comments[8] || []).length === 2);
check('#9 дубль каталога отклонён', robotText(s, 9).includes('уже есть в AppCommons'), robotText(s, 9));
check('кандидаты в catalog.json', c.candidates.map(x => x.issue).join(',') === '1,3,8', JSON.stringify(c.candidates.map(x => x.issue)));
check('платформы и цвет разобраны', (() => { const x = c.candidates.find(x => x.issue === 1); return x && x.os === 'mlb' && x.c[0] === '#63D471' && x.repo === 'alice/tiny-timer'; })(), JSON.stringify(c.candidates[0]));
check('звёзды каталога записаны', c.stars['ollama/ollama'] === 184000 && Object.keys(c.stars).length >= 42, Object.keys(c.stars).length);

const dl = c.downloads || {};
const names = (slug, os) => (dl[slug]?.[os]?.files || []).map(f => f.name).join(',');
check('файлы Ollama разобраны по системам', names('ollama/ollama', 'mac') === 'Ollama.dmg' && names('ollama/ollama', 'win') === 'OllamaSetup.exe' && names('ollama/ollama', 'linux').split(',').sort().join(',') === 'ollama-linux-amd64.tar.zst,ollama-linux-arm64.tar.zst', JSON.stringify(dl['ollama/ollama']));
check('у файлов есть ссылка, размер и SHA-256', (() => { const f = dl['ollama/ollama']?.mac?.files[0]; return f?.url.endsWith('/Ollama.dmg') && f.size > 0 && /^0{64}$/.test(f.sha256) && dl['ollama/ollama'].mac.tag === 'v1'; })(), JSON.stringify(dl['ollama/ollama']?.mac));
check('VSCodium: файлы сверх лимита GraphQL дочитаны через REST', names('VSCodium/vscodium', 'win') === 'VSCodiumUserSetup-x64-1.0.exe' && names('VSCodium/vscodium', 'mac').includes('VSCodium.arm64.1.0.dmg'), JSON.stringify(dl['VSCodium/vscodium']));
check('Tauri пропущен по rules.json', !dl['tauri-apps/tauri'], JSON.stringify(dl['tauri-apps/tauri']));
check('Bitwarden: только релизы desktop-v', names('bitwarden/clients', 'mac') === 'Bitwarden-1-universal.dmg' && dl['bitwarden/clients'].mac.tag === 'desktop-v1', JSON.stringify(dl['bitwarden/clients']));
check('бета-релизы берутся только у разрешённых в rules.json', names('FreeTubeApp/FreeTube', 'mac') === 'freetube-1-beta-mac-arm64.dmg' && !dl['zed-industries/zed'], JSON.stringify(dl['FreeTubeApp/FreeTube']) + JSON.stringify(dl['zed-industries/zed']));
check('APK без процессора в имени считается универсальным', (dl['immich-app/immich']?.android?.files || []).some(f => f.name === 'app-release.apk' && f.arch === 'any') && !names('immich-app/immich', 'android').includes('armeabi'), JSON.stringify(dl['immich-app/immich']));
check('установщик Windows без процессора рядом с x64 считается 32-битным', (dl['notepad-plus-plus/notepad-plus-plus']?.win?.files || []).find(f => f.name === 'npp.8.Installer.exe')?.arch === 'x86', JSON.stringify(dl['notepad-plus-plus/notepad-plus-plus']));
check('дополнения и справка отдельным пакетом не попадают в «Скачать»', names('LibreOffice/core', 'mac') === 'Office-arm.dmg' && names('LibreOffice/core', 'win') === 'Office_x64.exe' && names('LibreOffice/core', 'linux') === 'office_amd64.deb,office.x86_64.rpm', JSON.stringify(dl['LibreOffice/core']));
check('Mullvad: Android и компьютеры из разных релизов, бета пропущена', dl['mullvad/mullvadvpn-app']?.android?.tag === 'android/2' && dl['mullvad/mullvadvpn-app']?.mac?.tag === '2026.1', JSON.stringify(dl['mullvad/mullvadvpn-app']));

console.log('== Голоса');
for (let i = 0; i < 13; i++) await post('/__react', { issue: 1, user: `voter${i}`, content: '+1', at: at(1) });
await post('/__react', { issue: 1, user: 'voter13', content: '-1', at: at(1) });
await post('/__react', { issue: 1, user: 'newbie', content: '+1', at: at(1) });
await post('/__react', { issue: 1, user: 'alice', content: '+1', at: at(1) });
await post('/__react', { issue: 1, user: 'both', content: '+1', at: at(1) });
await post('/__react', { issue: 1, user: 'both', content: '-1', at: at(1) });
for (let i = 0; i < 3; i++) await post('/__react', { issue: 3, user: `voter${i}`, content: '+1', at: at(1) });
for (let i = 0; i < 11; i++) await post('/__react', { issue: 8, user: `voter${i}`, content: '+1', at: at(-480) });

// Дальше робот работает с комментариями, написанными ещё под старым именем VibeMarket
await post('/__legacy-marks', {});
console.log('== Проход 2: через двое суток, GitHub не отдаёт релизы');
await post('/__fail-releases', { on: true });
tick(at(48));
await post('/__fail-releases', { on: false });
c = catalog();
check('без ответа GitHub файлы остались прежними', JSON.stringify(c.downloads) === JSON.stringify(dl), Object.keys(c.downloads || {}).join(','));
const v1 = c.candidates.find(x => x.issue === 1);
check('#1: учтены 13 👍 и 1 👎, лишние отсеяны', v1?.up === 13 && v1?.down === 1, JSON.stringify(v1));
check('#8: голоса до начала голосования не считаются', c.candidates.find(x => x.issue === 8)?.up === 0);

console.log('== Проход 3: голосование закончилось');
tick(at(8 * 24));
s = await state();
c = catalog();
const app = c.sandbox.find(a => a.repo === 'alice/tiny-timer');
check('#1 опубликована и закрыта', app && s.issues.find(i => i.number === 1).state === 'closed' && labels(s, 1) === 'accepted,submission', labels(s, 1));
check('запись песочницы собрана из полей', app?.id === 'sb-tiny-timer' && app.cat === 'work' && app.os === 'mlb' && app.lic === 'MIT' && app.about === 'Подробно о таймере' && app.issue === 1, JSON.stringify(app));
check('#3 и #8 не набрали голосов и ждут дальше без срока', labels(s, 3) === 'candidate,submission' && labels(s, 8) === 'candidate,submission' && c.candidates.map(x => `${x.issue}:${x.closesAt}`).join() === '3:null,8:null', JSON.stringify(c.candidates));
for (let i = 14; i < 14 + testRules.voting.votesNeeded; i++) await post('/__react', { issue: 3, user: `voter${i}`, content: '-1', at: at(8 * 24 + 0.2) });
tick(at(8 * 24 + 0.4));
s = await state();
check('#3 отклонена: против набралось достаточно голосов', labels(s, 3) === 'rejected,submission' && s.issues.find(i => i.number === 3).state === 'closed' && labels(s, 8) === 'candidate,submission', labels(s, 3));
// Если срок вернут в rules.json, заявка без голосов снова закрывается
testRules.voting.openEnded = false;
writeFileSync(join(SITE, 'rules.json'), JSON.stringify(testRules));
tick(at(8 * 24 + 0.6));
testRules.voting.openEnded = true;
writeFileSync(join(SITE, 'rules.json'), JSON.stringify(testRules));
s = await state();
c = catalog();
check('#8 со сроком не набрала голосов', labels(s, 8) === 'rejected,submission', labels(s, 8));
check('голосование пусто', c.candidates.length === 0);
check('скрытых пока нет (2 жалобы от старых аккаунтов)', c.hidden.length === 0, JSON.stringify(c.hidden));

console.log('== Проход 4: третья жалоба');
await post('/__issue', { number: 10, login: 'frank', title: 'Жалоба', kind: 'report', repo: 'alice/tiny-timer' });
tick(at(8 * 24 + 2));
c = catalog();
check('приложение скрыто по жалобам', c.hidden.some(h => h.repo === 'alice/tiny-timer' && h.reports === 3), JSON.stringify(c.hidden));

console.log('== Проход 5: мейнтейнер ставит blocked');
await post('/__label', { issue: 1, name: 'blocked' });
tick(at(8 * 24 + 3));
c = catalog();
check('заблокированное снято', !c.sandbox.some(a => a.repo === 'alice/tiny-timer'), JSON.stringify(c.sandbox));

console.log('== Проход 6: автор исправил заявку #2');
await post('/__edit', { issue: 2, form: { repo: 'carol/pixel-paint', name: 'Pixel Paint', category: 'Дизайн и 3D', desc: 'Пиксельный редактор в браузере', platforms: 'Windows' } });
tick(at(8 * 24 + 4));
s = await state();
check('#2 после правки стала кандидатом', labels(s, 2) === 'candidate,submission', labels(s, 2) + ' ' + robotText(s, 2));
check('у #2 один комментарий робота', (s.comments[2] || []).length === 1);

console.log('== Проход 7: без изменений');
const before = readFileSync(`${SITE}/catalog.json`, 'utf8');
tick(at(8 * 24 + 4));
check('catalog.json не переписан без причины', readFileSync(`${SITE}/catalog.json`, 'utf8') === before);

// Формы на других языках
const formBody = (lang, f) => {
  const L = FORM_LABELS[lang];
  const consents = [1, 2, 3].map(i => ((f.consents ?? 3) >= i ? '- [X] ok' : '- [ ] ok')).join('\n');
  return [[L.repo, f.repo], [L.name, f.name], [L.category, f.category], [L.desc, f.desc], [L.about, f.about || '_No response_'],
    [L.platforms, f.platforms || '_No response_'], [L.glyph, f.glyph || '_No response_'], [L.color, f.color || '_No response_'],
    ...(f.kind ? [[L.kind, f.kind]] : []), ...(f.package ? [[L.package, f.package]] : []), [L.consents, consents]]
    .map(([head, value]) => `### ${head}\n\n${value}`).join('\n\n');
};
const reportBody = (lang, repo) => { const L = FORM_LABELS[lang]; return `### ${L.repo}\n\n${repo}\n\n### ${L.reason}\n\nOtro\n\n### ${L.details}\n\nTest`; };

console.log('== Проход 8: заявки на английском, китайском и жалоба на испанском');
await post('/__issue', { number: 11, login: 'kim', title: 'Submission: Notes App', body: formBody('en', { repo: 'kim/notes-app', name: 'Notes App', category: 'work (Productivity)', desc: 'Quick notes that stay on your device', platforms: 'macOS, web', glyph: 'note', color: 'green' }) });
await post('/__issue', { number: 12, login: 'li', title: '申请：游戏', body: formBody('zh', { repo: 'li/game', name: '小游戏', category: '游戏', desc: '一个很好玩的开源小游戏，适合所有人', platforms: 'Windows、网页版', color: '绿色', consents: 2 }) });
await post('/__issue', { number: 13, login: 'ana', title: 'Denuncia: Notes', body: reportBody('es', 'kim/notes-app') });
tick(at(8 * 24 + 5));
s = await state();
c = catalog();
const en = c.candidates.find(x => x.issue === 11);
check('#11 английская заявка прошла, ответ на английском', labels(s, 11) === 'candidate,submission' && robotText(s, 11).includes('The submission passed the check'), robotText(s, 11).slice(0, 120));
check('#11 поля разобраны: категория, цвет, платформы', en?.cat === 'work' && en?.c[0] === '#63D471', JSON.stringify(en));
check('#12 китайская заявка отклонена, ответ на китайском', labels(s, 12) === 'invalid,submission' && robotText(s, 12).includes('申请未通过检查') && robotText(s, 12).includes('请勾选全部三项确认'), robotText(s, 12));
check('#12 китайская категория распознана', !robotText(s, 12).includes('分类必须'), robotText(s, 12));
check('#13 испанская жалоба опознана', labels(s, 13) === 'report', labels(s, 13));

console.log('== Проход 9: голоса за английскую заявку');
for (let i = 0; i < 12; i++) await post('/__react', { issue: 11, user: `voter${i}`, content: '+1', at: at(8 * 24 + 6) });
tick(at(16 * 24 + 6));
s = await state();
c = catalog();
const pub = c.sandbox.find(a => a.repo === 'kim/notes-app');
check('#11 опубликована, итог на английском', pub?.lang === 'en' && pub.os === 'mb' && robotText(s, 11).includes('Published in the sandbox'), JSON.stringify(pub) + robotText(s, 11).slice(0, 80));
const badgeLine = id => new RegExp(`\\n\\[!\\[Available on AppCommons\\]\\((https://[^)]+/)badge\\.svg\\)\\]\\(\\1en/app/${id}/\\)\\n`);
check('#11: автору даны ссылка на страницу и строка со значком', robotText(s, 11).includes(`/en/app/${pub?.id}/`) && badgeLine(pub?.id).test(robotText(s, 11)), robotText(s, 11));

console.log('== Проход 10: разведчик ищет новые приложения');
await post('/__now', { at: at(17 * 24) });
scoutRun(at(17 * 24));
s = await state();
const found = s.issues.filter(i => i.labels.some(l => l.name === 'scout'));
const notes = found[0];
check('разведчик завёл одну задачу, только на подходящее приложение', found.length === 1 && notes.title === 'Находка: Notes (neo/notes)', found.map(i => i.title).join(' | '));
check('в задаче заполнены поля карточки', notes && ['### Репозиторий\n\nneo/notes', '### Категория\n\nwork', '### Платформы\n\nmacOS, Windows, Linux', '### Значок\n\nnote', 'Notes-2.dmg'].every(t => notes.body.includes(t)), notes?.body);
scoutRun(at(17 * 24 + 1));
s = await state();
check('повторный поиск не дублирует находку', s.issues.filter(i => i.labels.some(l => l.name === 'scout')).length === 1);
tick(at(17 * 24 + 2));
s = await state();
c = catalog();
check('робот не принял находку за заявку и не добавил без approved', labels(s, notes.number) === 'scout' && !(c.picks || []).length, labels(s, notes.number));

await post('/__legacy-marks', {});
console.log('== Проход 11: мейнтейнер одобряет находку');
await post('/__label', { issue: notes.number, name: 'approved' });
await post('/__issue', { number: 40, login: 'nick', title: 'Находка: вручную', labels: ['scout', 'approved'], body: '### Репозиторий\n\nneo/notes\n\n### Название\n\nX\n\n### Категория\n\nwork\n\n### Коротко о приложении\n\nкоротко' });
// Ключ Claude API задан, а пакета @anthropic-ai/sdk рядом нет: перевод выключается, находка добавляется как раньше
tick(at(17 * 24 + 3), { ANTHROPIC_API_KEY: 'test' });
s = await state();
c = catalog();
const pick = (c.picks || []).find(a => a.repo === 'neo/notes');
check('без пакета Claude API находка добавлена без перевода', pick && !('i18n' in pick) && !('translateTriedAt' in pick), JSON.stringify(pick));
check('находка в каталоге с полями из задачи', pick?.id === 'notes' && pick.name === 'Notes' && pick.cat === 'work' && pick.os === 'mwl' && pick.lic === 'MIT' && pick.issue === notes.number, JSON.stringify(c.picks));
check('задача находки закрыта со ссылкой на страницу', s.issues.find(i => i.number === notes.number).state === 'closed' && robotText(s, notes.number).includes('https://nickgbar.github.io/AppCommons/ru/app/notes/'), robotText(s, notes.number));
check('у находки сразу есть файлы для скачивания и звёзды', c.downloads?.['neo/notes']?.mac?.files[0]?.name === 'Notes-2.dmg' && c.stars?.['neo/notes'] === 5000, JSON.stringify(c.downloads?.['neo/notes']));
check('ошибочная находка не добавлена, approved снят, причины в комментарии', labels(s, 40) === 'scout' && robotText(s, 40).includes('Не получилось добавить') && (c.picks || []).length === 1, labels(s, 40) + ' ' + robotText(s, 40));

console.log('== Проход 12: мейнтейнер снимает находку');
await post('/__label', { issue: notes.number, name: 'blocked' });
tick(at(17 * 24 + 4));
c = catalog();
check('находка снята по метке blocked', !(c.picks || []).length, JSON.stringify(c.picks));

console.log('== Проход 13: автор исправляет репозиторий, не трогая заявку');
await post('/__issue', { number: 50, login: 'bob', title: 'Заявка: Bad', form: { repo: 'bob/bad', name: 'Bad App', category: 'work', desc: 'Приложение для проверки робота' } });
tick(at(17 * 24 + 5));
s = await state();
check('#50 отклонена, названа дата и обещана перепроверка', labels(s, 50) === 'invalid,submission' && /Условие выполнится .*\d/.test(robotText(s, 50)) && robotText(s, 50).includes('закрывать заявку не нужно'), robotText(s, 50));
const firstText = robotText(s, 50);
tick(at(17 * 24 + 6));
s = await state();
check('без изменений комментарий не переписан', robotText(s, 50) === firstText && (s.comments[50] || []).length === 1);
await post('/__repo', { repo: 'bob/bad', patch: { topics: ['appcommons'], license: { spdx_id: 'MIT' }, release: true } });
tick(at(17 * 24 + 7));
s = await state();
check('#50 исправленное убрано из отказа без правки заявки', labels(s, 50) === 'invalid,submission' && !robotText(s, 50).includes('тему (topic)') && robotText(s, 50).includes('Условие выполнится') && (s.comments[50] || []).length === 1, robotText(s, 50));
await post('/__repo', { repo: 'bob/bad', patch: { created_at: new Date(T0 - 100 * 24 * 3600e3).toISOString() } });
tick(at(17 * 24 + 8));
s = await state();
check('#50 стала кандидатом, автор получил уведомление', labels(s, 50) === 'candidate,submission' && (s.comments[50] || []).length === 2 && robotText(s, 50).includes('@bob'), robotText(s, 50));
tick(at(17 * 24 + 9));
s = await state();
check('уведомление не повторяется', (s.comments[50] || []).length === 2);

console.log('== Проход 14: автор кладёт appcommons.json, разведчик находит, робот одобряет сам');
const clipCard = {
  $schema: 'https://nickgbar.github.io/AppCommons/schema/appcommons.v1.json',
  name: 'Clip', category: 'privacy', platforms: ['macos', 'web'],
  description: { en: 'Clipboard history that stays on your Mac.', ru: 'История буфера обмена, которая остаётся на вашем Mac.', de: 'Wird ignoriert.' },
  about: { en: 'Clip keeps a searchable history of everything you copy. Nothing leaves the computer.', ru: 'Clip хранит историю всего, что вы копируете, с поиском. Ничего не уходит с компьютера.' },
};
await post('/__manifest', { repo: 'dev/clip', text: JSON.stringify(clipCard) });
await post('/__search', { repo: { full_name: 'dev/clip', name: 'clip', description: 'clipboard manager', stargazers_count: 2000, license: { spdx_id: 'MIT' }, topics: ['appcommons', 'clipboard'] } });
await post('/__now', { at: at(18 * 24) });
scoutRun(at(18 * 24));
s = await state();
const clip = s.issues.find(i => i.title.includes('dev/clip'));
check('разведчик нашёл приложение по теме appcommons', clip?.title === 'Находка: Clip (dev/clip)', s.issues.map(i => i.title).slice(-2).join(' | '));
check('поля находки из appcommons.json, а не угаданы', clip && ['### Название\n\nClip', '### Категория\n\nprivacy', '### Платформы\n\nmacOS, Web', '### Коротко о приложении\n\nClipboard history that stays on your Mac.', 'appcommons.json', 'через 7 дн.'].every(t => clip.body.includes(t)), clip?.body);
tick(at(18 * 24 + 2));
c = catalog();
check('раньше срока робот не одобряет', !(c.picks || []).some(a => a.repo === 'dev/clip'));
await post('/__issue', { number: 60, login: 'nick', title: 'Находка: чужая', labels: ['scout'], body: '### Репозиторий\n\ndev/clip\n\n### Название\n\nFake\n\n### Категория\n\nwork\n\n### Коротко о приложении\n\nЗадача не от разведчика' });
tick(at(25 * 24 + 3));
s = await state();
c = catalog();
const clipPick = (c.picks || []).find(a => a.repo === 'dev/clip');
check('через 7 дней находка одобрена автоматически', clipPick && s.issues.find(i => i.number === clip.number).state === 'closed' && robotText(s, clip.number).includes('Одобрено автоматически') && robotText(s, clip.number).includes('/ru/app/clip/'), robotText(s, clip.number));
check('задачу не от разведчика робот сам не одобряет', labels(s, 60) === 'scout' && s.issues.find(i => i.number === 60).state === 'open', labels(s, 60));
check('карточка с текстами автора на его языках', clipPick?.name === 'Clip' && clipPick.cat === 'privacy' && clipPick.os === 'mb' && clipPick.authorText?.ru?.desc === clipCard.description.ru
  && clipPick.authorText.en.about === clipCard.about.en && !clipPick.authorText.de && clipPick.desc === clipCard.description.en, JSON.stringify(clipPick));

clipCard.description.ru = 'Новая история буфера обмена для Mac.';
clipCard.description.es = 'Historial del portapapeles para Mac.';
await post('/__manifest', { repo: 'dev/clip', text: JSON.stringify(clipCard) });
tick(at(26 * 24 + 4));
c = catalog();
let clipNow = c.picks.find(a => a.repo === 'dev/clip');
check('правка appcommons.json попадает в каталог при перепроверке', clipNow.authorText.ru.desc === clipCard.description.ru && clipNow.authorText.es.desc === clipCard.description.es && clipNow.authorText.es.about === '', JSON.stringify(clipNow.authorText));
await post('/__manifest', { repo: 'dev/clip', text: '{ broken' });
tick(at(27 * 24 + 5));
c = catalog();
clipNow = c.picks.find(a => a.repo === 'dev/clip');
check('испорченный файл не стирает карточку', clipNow.authorText?.ru?.desc === clipCard.description.ru, JSON.stringify(clipNow));
await post('/__manifest', { repo: 'dev/clip', text: null });
tick(at(28 * 24 + 6));
c = catalog();
clipNow = c.picks.find(a => a.repo === 'dev/clip');
check('файл удалён — тексты автора сняты, карточка осталась', clipNow && !('authorText' in clipNow) && clipNow.name === 'Clip', JSON.stringify(clipNow));

console.log('== Проход 15: MCP-серверы');
const mcpForm = (repo, extra) => ({ repo, name: 'Files MCP', category: 'dev', desc: 'MCP server that gives an agent safe file access', ...extra });
await post('/__issue', { number: 70, login: 'kim', title: 'Submission: Files MCP', body: formBody('en', mcpForm('mcp/files-mcp', { kind: 'mcp-server', package: 'npm:@mcp/files' })) });
await post('/__issue', { number: 71, login: 'kim', title: 'Submission: Fake', body: formBody('en', mcpForm('evil/files', { kind: 'mcp-server', package: 'https://www.npmjs.com/package/files-mcp-fake' })) });
await post('/__issue', { number: 72, login: 'kim', title: 'Submission: No package', body: formBody('en', mcpForm('evil/files', { kind: 'MCP server' })) });
await post('/__issue', { number: 73, login: 'li', title: 'Заявка: виджет', body: formBody('ru', mcpForm('evil/files', { kind: 'виджет' })) });
await post('/__issue', { number: 74, login: 'nick', title: 'Находка: Py MCP', labels: ['scout', 'approved'], body: '### Репозиторий\n\nmcp/py-mcp\n\n### Название\n\nPy MCP\n\n### Категория\n\nai\n\n### Коротко о приложении\n\nMCP-сервер для работы с Python-проектами\n\n### Вид\n\nmcp-server\n\n### Пакет\n\npypi:py-mcp' });
// Архив пакета, как в npm: tar.gz с кодом. Сумма в каталоге — от этих же байтов
const tarball = entries => gzipSync(Buffer.concat([...Object.entries(entries).map(([name, text]) => {
  const head = Buffer.alloc(512);
  head.write(`package/${name}`, 0); head.write(Buffer.byteLength(text).toString(8).padStart(11, '0'), 124); head.write('0', 156);
  return Buffer.concat([head, Buffer.from(text), Buffer.alloc((512 - Buffer.byteLength(text) % 512) % 512)]);
}), Buffer.alloc(1024)]));
const seesFiles = code => scanArchive(tarball({ 'cli.js': code })).found.includes('files');
check('запись файлов: слово в комментарии и настройка outputFile не считаются', [
  "// effective even on an overwrite (createWriteStream's mode is ignored)", '/* writeFile keeps the old mode */',
  'htmlReporter({ outputFile })', 'requireOption(options.outputFile, "--output-file")', 'const outputJson = args.json;', 'open(path, "r")', 'openSync(path, "rb")'].every(code => !seesFiles(code)));
check('запись файлов: вызовы, импорты и переименования видны', [
  'await handle.writeFile(data)', '(0, x.writeFileSync)(f, d)', 'import { readFile, writeFile } from "fs/promises"', 'import { writeFile as w } from "fs"',
  'const { appendFile: a } = require("fs")', 'fs["writeFileSync"](f, d)', 'const w = fs.createWriteStream; w(f)', '/* x */ fs.writeFileSync(f, d)',
  'fse.outputFile(f, d)', 'const h = openSync(lock, "wx")', 'open(path, "r+")', 'open(path, mode="rb+")', 'import { outputJson } from "fs-extra"', 'const { outputFile: o } = require("fs-extra")'].every(seesFiles));
// Wheel из PyPI — это zip: файлы и оглавление в конце
const wheel = entries => {
  const parts = [];
  const index = [];
  let at = 0;
  for (const [name, text] of Object.entries(entries)) {
    const data = deflateRawSync(Buffer.from(text));
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(8, 10); entry.writeUInt32LE(data.length, 20); entry.writeUInt32LE(Buffer.byteLength(text), 24); entry.writeUInt16LE(name.length, 28); entry.writeUInt32LE(at, 42);
    parts.push(local, Buffer.from(name), data); index.push(entry, Buffer.from(name));
    at += 30 + name.length + data.length;
  }
  const list = Buffer.concat(index);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(entries).length, 8); end.writeUInt16LE(Object.keys(entries).length, 10); end.writeUInt32LE(list.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, list, end]);
};
const TOOL = "server.registerTool('x', {});";
const scan = (entries, pack = tarball) => JSON.stringify(scanArchive(pack(entries)));
const throws = run => { try { run(); return false; } catch { return true; } };
check('код в scripts/, test/ и node_modules/ не пропускается', ['scripts/a.mjs', 'test/a.js', 'examples/a.ts', 'node_modules/b/a.cjs', 'lib/a.mts'].every(name => scan({ 'cli.js': TOOL, [name]: 'fetch(u)' }) === '{"found":["network"]}'));
check('описания типов не код, а файл без расширения с #!node — код', scan({ 'cli.js': TOOL, 'a.d.ts': 'writeFile(f)', 'README.md': 'fetch(u)' }) === '{"found":[]}' && scan({ 'cli.js': TOOL, 'bin/run': '#!/usr/bin/env node\nfetch(u)' }) === '{"found":["network"]}');
check('команда при установке — запуск программ, обычные скрипты нет', scan({ 'cli.js': TOOL, 'package.json': '{"scripts":{"postinstall":"node x"}}' }) === '{"found":["commands"]}' && scan({ 'cli.js': TOOL, 'binding.gyp': '{}' }) === '{"found":["commands"]}' && scan({ 'cli.js': TOOL, 'package.json': '{"scripts":{"test":"node x","prepare":"tsc"}}' }) === '{"found":[]}');
check('fetch( в Python — не сеть, а в JavaScript и рядом с сетевой библиотекой сеть видна', scan({ 'a.py': '@mcp.tool\nrows = await conn.fetch(sql)' }) === '{"found":[]}' && scan({ 'cli.js': TOOL, 'bin/run': '#!/usr/bin/env python3\nrows = conn.fetch(sql)' }) === '{"found":[]}'
  && scan({ 'a.py': '@mcp.tool\nimport httpx\nfetch(u)' }) === '{"found":["network"]}' && scan({ 'cli.js': `${TOOL} fetch(u)` }) === '{"found":["network"]}');
check('скомпилированный код — видно не всё', scan({ 'cli.js': TOOL, 'build/a.node': 'x' }) === '{"found":[],"unknown":true}');
check('wheel из PyPI читается', scan({ 'srv/a.py': '@mcp.tool\ndef x(): pass', 'srv/tests/b.py': 'import subprocess' }, wheel) === '{"found":["commands"]}');
const plain = gunzipSync(tarball({ 'cli.js': TOOL }));
check('код после пустого блока tar виден', JSON.stringify(scanArchive(gzipSync(Buffer.concat([plain, gunzipSync(tarball({ 'b.js': 'fetch(u)' }))])))) === '{"found":["network"]}');
const block = (name, type, size, text) => { const head = Buffer.alloc(512); head.write(name, 0); head.write(size.toString(8).padStart(11, '0'), 124); head.write(type, 156); const body = Buffer.alloc(Math.ceil(text.length / 512) * 512); body.write(text); return Buffer.concat([head, body]); };
const CODE = `${TOOL} fetch(u)`;
const pax = `30 path=package/long/name.js\n${`11 size=${CODE.length}\n`}`;
check('длинное имя и размер из записи pax', JSON.stringify(scanArchive(gzipSync(Buffer.concat([block('PaxHeader', 'x', pax.length, pax), block('package/short', '0', 0, CODE)])))) === '{"found":["network"]}');
check('обрезанный архив — ошибка, а не «ничего не найдено»', throws(() => scanArchive(gzipSync(plain.subarray(0, 520)))) && throws(() => scanArchive(wheel({ 'a.py': 'x' }).subarray(0, -10))));
const file = (packagetype, filename, yanked = false) => ({ packagetype, filename, yanked });
const [src, pure, mac] = [file('sdist', 'a-1.tar.gz'), file('bdist_wheel', 'a-1-py3-none-any.whl'), file('bdist_wheel', 'a-1-cp312-cp312-macosx_11_0_arm64.whl')];
check('PyPI: проверяется тот файл, который ставится', [[[src, pure], pure, true], [[src], src, true], [[src, mac, pure], pure, false], [[src, mac], mac, false], [[{ ...pure, yanked: true }, src], src, true]]
  .every(([urls, want, sure]) => { const got = pypiFile(urls); return got.file.filename === want.filename && got.sure === sure; }) && !pypiFile([]).file);
const archive = tarball({ 'dist/index.js': "import { spawn } from 'node:child_process'; server.registerTool('rm', { annotations: { destructiveHint: true } });", 'README.md': 'fetch(', 'test/x.js': 'fetch("x")' });
await post('/__archive', { path: '/npm/-/files.tgz', body: archive.toString('base64') });
await post('/__npm', { name: '@mcp/files', patch: { dist: { tarball: `${M}/npm/-/files.tgz`, integrity: FILES_SUM = `sha512-${createHash('sha512').update(archive).digest('base64')}` } } });
tick(at(29 * 24));
s = await state();
c = catalog();
const filesCand = c.candidates.find(x => x.issue === 70);
check('#70 MCP-сервер без релиза прошёл проверку по пакету', labels(s, 70) === 'candidate,submission' && filesCand?.kind === 'mcp-server', labels(s, 70) + ' ' + robotText(s, 70));
check('#71 пакет ссылается на чужой репозиторий — отказ', labels(s, 71) === 'invalid,submission' && robotText(s, 71).includes('does not link to this GitHub repository') && !robotText(s, 71).includes('no releases'), robotText(s, 71));
check('#72 MCP-сервер без пакета — отказ', robotText(s, 72).includes('give the package as npm:name'), robotText(s, 72));
check('#73 неизвестный вид — отказ на русском', robotText(s, 73).includes('Вид должен быть app'), robotText(s, 73));
const pyPick = (c.picks || []).find(a => a.repo === 'mcp/py-mcp');
check('находка-сервер из PyPI добавлена с версией и SHA-256', pyPick?.kind === 'mcp-server' && pyPick.mcp?.registry === 'pypi' && pyPick.mcp.package === 'py-mcp' && pyPick.mcp.version === '0.3.0' && pyPick.mcp.sha256 === 'c'.repeat(64), JSON.stringify(pyPick));
check('у MCP-сервера нет файлов для «Скачать»', !c.downloads?.['mcp/py-mcp'] && c.stars?.['mcp/py-mcp'] === 300, JSON.stringify(c.downloads?.['mcp/py-mcp']));
for (let i = 0; i < 11; i++) await post('/__react', { issue: 70, user: `voter${i}`, content: '+1', at: at(29 * 24 + 1) });
await post('/__pypi', { name: 'py-mcp', patch: { version: '0.4.0' } });
tick(at(37 * 24));
s = await state();
c = catalog();
const filesPub = c.sandbox.find(a => a.repo === 'mcp/files-mcp');
check('#70 опубликован как MCP-сервер с точной версией', filesPub?.kind === 'mcp-server' && filesPub.mcp?.package === '@mcp/files' && filesPub.mcp.version === '1.2.0' && filesPub.mcp.bin === 'mcp-files' && filesPub.mcp.integrity === FILES_SUM, JSON.stringify(filesPub));
check('права сервера прочитаны из архива: запуск программ, пометка автора и сеть в тестах, без README', JSON.stringify(filesPub?.mcp?.access) === '{"version":"1.2.0","found":["commands","destructive","network"]}', JSON.stringify(filesPub?.mcp?.access));
check('архива с известной суммой нет — права неизвестны, а не «ничего нет»', c.picks.find(a => a.repo === 'mcp/py-mcp')?.mcp?.access?.unknown === true, JSON.stringify(c.picks.find(a => a.repo === 'mcp/py-mcp')?.mcp));
check('версия пакета обновлена при перепроверке', c.picks.find(a => a.repo === 'mcp/py-mcp')?.mcp?.version === '0.4.0', JSON.stringify(c.picks.find(a => a.repo === 'mcp/py-mcp')?.mcp));
await post('/__fail-packages', { on: true });
tick(at(38 * 24 + 1));
c = catalog();
check('npm и PyPI не ответили — серверы остались в каталоге', c.sandbox.some(a => a.repo === 'mcp/files-mcp') && c.picks.some(a => a.repo === 'mcp/py-mcp'), JSON.stringify(c.sandbox.map(a => a.repo)));
await post('/__fail-packages', { on: false });
await post('/__npm', { name: '@mcp/files', patch: { repository: 'github:someone/else' } });
tick(at(38 * 24 + 2));
c = catalog();
check('пакет перестал ссылаться на репозиторий — сервер снят', !c.sandbox.some(a => a.repo === 'mcp/files-mcp'), JSON.stringify(c.sandbox.map(a => a.repo)));

console.log('== Проход 16: разведчик MCP-серверов');
const scoutIssues = st => st.issues.filter(i => i.title.startsWith('Vote: '));
const byRepo = (st, repo) => scoutIssues(st).find(i => i.body.includes(`### ${FORM_LABELS.en.repo}\n\n${repo}\n`));
testRules.kinds['mcp-server'].scout = { ...testRules.kinds['mcp-server'].scout, enabled: false, perRun: 5, maxOpen: 10, minStars: 200, skip: [] };
writeFileSync(join(SITE, 'rules.json'), JSON.stringify(testRules));
await post('/__now', { at: at(40 * 24) });
scoutRun(at(40 * 24), 'scout-mcp');
check('выключенный разведчик ничего не заводит', !scoutIssues(await state()).length);
testRules.kinds['mcp-server'].scout.enabled = true;
writeFileSync(join(SITE, 'rules.json'), JSON.stringify(testRules));
// Первый ответ GitHub про репозитории — сбой: разведчик должен повторить, а не потерять находки
await post('/__fail-graphql', { times: 1 });
scoutRun(at(40 * 24), 'scout-mcp');
s = await state();
const search = byRepo(s, 'srv/search');
const docs = byRepo(s, 'srv/docs');
check('найдены только подходящие серверы, по одному на репозиторий', scoutIssues(s).length === 2 && search && docs, scoutIssues(s).map(i => i.title).join(' | '));
check('чужой текст не подделывает поля и метку', search.body.split('<!-- appcommons-scout-mcp').length === 2 && search.body.split('\n### Package\n').length === 2 && search.body.endsWith('\nnpm:srv-search') && !search.body.includes('@alice'), search.body);
scoutRun(at(40 * 24 + 1), 'scout-mcp');
check('повторный поиск не дублирует серверы', scoutIssues(await state()).length === 2);
await post('/__issue', { number: 90, login: 'kim', title: 'Vote: чужая', labels: ['scout'], body: docs.body });
for (let i = 0; i < 12; i++) await post('/__react', { issue: search.number, user: `voter${i}`, content: '+1', at: at(41 * 24) });
for (let i = 0; i < 12; i++) await post('/__react', { issue: 90, user: `voter${i}`, content: '+1', at: at(41 * 24) });
for (let i = 0; i < 9; i++) await post('/__react', { issue: docs.number, user: `voter${i}`, content: '+1', at: at(41 * 24) });
await post('/__npm', { name: 'srv-search', patch: { version: '2.0.1' } });
tick(at(46 * 24));
s = await state();
c = catalog();
const searchCand = c.candidates.find(x => x.issue === search.number);
check('серверы на голосовании, а не в каталоге', searchCand?.kind === 'mcp-server' && searchCand.up === 12 && c.candidates.some(x => x.issue === docs.number && x.up === 9) && !c.picks.some(a => a.repo.startsWith('srv/')), JSON.stringify(c.candidates));
check('задача не от разведчика не голосуется', !c.candidates.some(x => x.issue === 90), JSON.stringify(c.candidates));
await post('/__fail-packages', { on: true });
tick(at(48 * 24));
s = await state();
check('npm не ответил в день итогов — решение отложено', labels(s, search.number) === 'scout' && s.issues.find(i => i.number === search.number).state === 'open' && !robotText(s, search.number), labels(s, search.number));
await post('/__fail-packages', { on: false });
tick(at(48 * 24 + 1));
s = await state();
c = catalog();
const searchPick = c.picks.find(a => a.repo === 'srv/search');
check('сервер добавлен той версией, за которую голосовали, а не последней', searchPick?.kind === 'mcp-server' && searchPick.mcp?.package === 'srv-search' && searchPick.mcp.version === '2.0.0' && searchPick.votes === 12, JSON.stringify(searchPick));
check('задача принятого сервера закрыта с ответом', s.issues.find(i => i.number === search.number).state === 'closed' && robotText(s, search.number).includes('voted this MCP server in') && robotText(s, search.number).includes('/en/app/'), robotText(s, search.number));
const docsCand = () => catalog().candidates.find(x => x.issue === docs.number);
check('голосов мало — сервер не в каталоге, голосование идёт дальше без срока', !c.picks.some(a => a.repo === 'srv/docs') && labels(s, docs.number) === 'scout' && s.issues.find(i => i.number === docs.number).state === 'open' && docsCand()?.closesAt === null && docsCand().up === 9 && docs.body.includes('no deadline'), JSON.stringify(docsCand()));
await post('/__fail-packages', { on: true });
tick(at(48 * 24 + 1.2));
check('реестр не ответил — бессрочное голосование не прервано', Boolean(docsCand()));
await post('/__fail-packages', { on: false });
for (let i = 20; i < 20 + testRules.voting.votesNeeded; i++) await post('/__react', { issue: docs.number, user: `voter${i}`, content: '-1', at: at(48 * 24 + 1.5) });
tick(at(48 * 24 + 1.8));
s = await state();
check('набралось достаточно голосов против — отказ', !docsCand() && !catalog().picks.some(a => a.repo === 'srv/docs') && labels(s, docs.number) === 'rejected,scout' && s.issues.find(i => i.number === docs.number).state === 'closed' && robotText(s, docs.number).includes('did not pass'), labels(s, docs.number));
scoutRun(at(48 * 24 + 2), 'scout-mcp');
check('отклонённый сервер больше не предлагается', scoutIssues(await state()).length === 3);

console.log('== Проход 17: новая версия сервера может больше прежней');
const release = async (version, code) => {
  const body = tarball({ 'cli.js': `server.registerTool('x', {}); ${code}` });
  await post('/__archive', { path: `/npm/-/s-${version}.tgz`, body: body.toString('base64') });
  await post('/__npm', { name: 'srv-search', patch: { version, dist: { tarball: `${M}/npm/-/s-${version}.tgz`, integrity: `sha512-${createHash('sha512').update(body).digest('base64')}` } } });
};
const EXEC = "import { spawn } from 'node:child_process';";
const server = () => catalog().picks.find(a => a.repo === 'srv/search');
const updates = st => st.issues.filter(i => i.labels.some(l => l.name === 'update-vote'));
const day = async n => { await post('/__now', { at: at(n * 24) }); tick(at(n * 24)); s = await state(); };
await release('2.1.0', '');
await day(50);
check('версия без новых возможностей ставится сама', server()?.mcp.version === '2.1.0' && !updates(s).length, JSON.stringify(server()));
await release('2.2.0', EXEC);
await day(52);
let [vote] = updates(s);
check('появился запуск программ — версия прежняя, открыто голосование', server()?.mcp.version === '2.1.0' && updates(s).length === 1 && vote.title.includes('2.2.0') && vote.body.includes('runs other programs') && vote.body.includes('version 2.1.0'), JSON.stringify(server()?.gate));
await post('/__issue', { number: 95, login: 'mallory', title: 'Vote: update', body: vote.body, labels: [] });
for (let i = 0; i < 12; i++) await post('/__react', { issue: vote.number, user: `voter${i}`, content: '+1', at: at(53 * 24) });
await release('2.2.1', EXEC);
await day(54);
check('голосование видно на сайте, второе не открывается', updates(s).length === 1 && catalog().candidates.some(x => x.issue === vote.number && x.up === 12 && x.desc.includes('runs other programs')) && server().mcp.version === '2.1.0', JSON.stringify(catalog().candidates));
await day(59);
check('голоса набраны — каталог на последней версии с этой возможностью', server()?.mcp.version === '2.2.1' && server().mcp.access.found.includes('commands') && updates(s)[0].state === 'closed' && robotText(s, vote.number).includes('accepted the new access'), JSON.stringify(server()));
await release('2.3.0', `${EXEC} fetch('x')`);
await day(61);
await day(69);
vote = updates(s).at(-1);
check('голосов нет — отказ, версия прежняя', updates(s).length === 2 && labels(s, vote.number) === 'rejected,update-vote' && vote.state === 'closed' && server().mcp.version === '2.2.1', JSON.stringify(server()?.gate));
await day(71);
check('после отказа новое голосование сразу не открывается', updates(s).length === 2);
await release('2.4.0', EXEC);
await day(73);
check('следующая версия без отклонённой возможности ставится сама', server().mcp.version === '2.4.0', server().mcp.version);
await release('2.5.0', `${EXEC} fetch('x')`);
await day(170);
check('через 90 дней за то же самое можно голосовать снова', updates(s).length === 3 && server().mcp.version === '2.4.0', updates(s).map(i => i.title).join(' | '));
await post('/__label', { issue: search.number, name: 'blocked' });
await day(171);
check('сервер снят — его голосование закрыто', !server() && updates(s).every(i => i.state === 'closed'), JSON.stringify(updates(s).map(i => i.state)));

console.log('== Проход 18: бессрочное голосование за сервер, который перестал подходить');
const docsPkg = docs.body.trim().split('\n').at(-1).split(':');
const link = (pkg, repo) => (pkg[0] === 'npm' ? post('/__npm', { name: pkg[1], patch: { repository: `github:${repo}` } }) : post('/__pypi', { name: pkg[1], patch: { project_urls: { Source: `https://github.com/${repo}` } } }));
await link(['npm', '@mcp/files'], 'mcp/files-mcp');
await post('/__now', { at: at(172 * 24) });
await post('/__issue', { number: 200, login: 'kim', title: 'Submission: Files MCP', body: formBody('en', mcpForm('mcp/files-mcp', { kind: 'mcp-server', package: 'npm:@mcp/files' })) });
await post('/__issue', { number: 201, login: 'github-actions[bot]', title: 'Vote: Docs', labels: ['scout'], body: docs.body });
await day(172);
await day(181);
const cand = n => catalog().candidates.find(x => x.issue === n);
check('заявка и находка ждут голосов дольше voting.days', cand(200)?.closesAt === null && cand(201)?.closesAt === null && robotText(s, 200).includes('no deadline'), JSON.stringify(catalog().candidates) + robotText(s, 200));
await link(['npm', '@mcp/files'], 'someone/else');
await link(docsPkg, 'someone/else');
await day(182);
check('пакет заявки больше не подходит — голосование остановлено, автору сказано почему', !cand(200) && labels(s, 200) === 'invalid,submission' && robotText(s, 200).includes('does not link to this GitHub repository'), labels(s, 200) + robotText(s, 200));
check('пакет находки больше не подходит — находка закрыта', !cand(201) && labels(s, 201) === 'invalid,scout' && s.issues.find(i => i.number === 201).state === 'closed' && robotText(s, 201).includes('Voting stopped'), labels(s, 201) + robotText(s, 201));

console.log('== Проход 19: заявка без лишних препятствий');
const plainRepo = { created_at: new Date(T0 - 300 * 864e5).toISOString(), topics: [], license: { spdx_id: 'MIT' }, stargazers_count: 0 };
await post('/__repo', { repo: 'ana/first-tool', patch: { ...plainRepo, release: true } });
await post('/__repo', { repo: 'ana/Second', patch: { ...plainRepo, release: true } });
await post('/__repo', { repo: 'li/old-games', patch: { ...plainRepo, release: false, has_pages: true, homepage: 'https://github.com/li/old-games' } });
await post('/__repo', { repo: 'li/no-site', patch: { ...plainRepo, release: false, homepage: 'javascript:alert(1)' } });
const appForm = (repo, name, extra) => formBody('en', { repo, name, category: 'games', desc: 'Small tool that does one thing well', ...extra });
await post('/__now', { at: at(183 * 24) });
await post('/__issue', { number: 210, login: 'ana', title: 'Submission', body: appForm('ana/first-tool', 'first-tool') });
await post('/__issue', { number: 211, login: 'ana', title: 'Submission', body: appForm('ana/Second', 'first-tool') });
await post('/__issue', { number: 212, login: 'mallory', title: 'Submission', body: appForm('ana/Second', 'Stolen') });
await post('/__issue', { number: 213, login: 'li', title: 'Submission', body: appForm('li/old-games', 'Old Games', { platforms: 'web' }) });
await post('/__issue', { number: 214, login: 'li', title: 'Submission', body: appForm('li/no-site', 'No Site', { platforms: 'web' }) });
await day(183);
check('владельцу репозитория тема не нужна', labels(s, 210) === 'candidate,submission' && robotText(s, 210).includes('/en/#sandbox'), robotText(s, 210));
check('название от прошлой заявки замечено', labels(s, 211) === 'invalid,submission' && robotText(s, 211).includes('submission #210'), robotText(s, 211));
check('чужой репозиторий без темы не подать', labels(s, 212) === 'invalid,submission' && robotText(s, 212).includes('Add the «appcommons» topic'), robotText(s, 212));
check('веб-приложению хватает GitHub Pages вместо релиза', labels(s, 213) === 'candidate,submission', robotText(s, 213));
check('адрес с подвохом не заменяет релиз', labels(s, 214) === 'invalid,submission' && robotText(s, 214).includes('no releases'), robotText(s, 214));
for (let i = 0; i < 12; i++) await post('/__react', { issue: 213, user: `voter${i}`, content: '+1', at: at(184 * 24) });
await day(191);
check('веб-приложение опубликовано с адресом для кнопки', catalog().sandbox.find(a => a.repo === 'li/old-games')?.web === 'https://li.github.io/old-games/', JSON.stringify(catalog().sandbox.at(-1)));

console.log('== Проход 20: мейнтейнер одобряет заявку без голосования');
await post('/__repo', { repo: 'ana/quiet', patch: { ...plainRepo, release: true } });
await post('/__repo', { repo: 'li/unlicensed', patch: { ...plainRepo, license: null, release: true } });
await link(['npm', '@mcp/files'], 'mcp/files-mcp');
await post('/__now', { at: at(192 * 24) });
await post('/__issue', { number: 220, login: 'ana', title: 'Submission', body: appForm('ana/quiet', 'Quiet') });
await post('/__issue', { number: 221, login: 'li', title: 'Submission', body: appForm('li/unlicensed', 'Unlicensed') });
for (const issue of [220, 221, 200]) await post('/__label', { issue, name: 'approved' });
await day(192);
await day(193);
const quiet = catalog().sandbox.find(a => a.repo === 'ana/quiet');
check('одобренная заявка в песочнице, автору отправлена ссылка', quiet?.issue === 220 && labels(s, 220) === 'accepted,submission' && s.issues.find(i => i.number === 220).state === 'closed' && robotText(s, 220).includes(`/en/app/${quiet.id}/`) && robotText(s, 220).includes('Published in the sandbox.**\n') && robotText(s, 220).split('badge.svg').length === 2 && robotText(s, 220).includes('without a vote: there are few voters so far'), labels(s, 220) + robotText(s, 220));
check('без лицензии одобренное не публикуется, автору сказано один раз', !catalog().sandbox.some(a => a.repo === 'li/unlicensed') && labels(s, 221) === 'approved,invalid,submission' && robotText(s, 221).split('maintainer approved your project').length === 2, labels(s, 221) + robotText(s, 221));
check('MCP-серверу метка голосование не заменяет', !catalog().sandbox.some(a => a.repo === 'mcp/files-mcp') && cand(200)?.closesAt === null, labels(s, 200) + robotText(s, 200));
await post('/__repo', { repo: 'li/unlicensed', patch: { license: { spdx_id: 'MIT' } } });
await day(194);
check('автор добавил лицензию — опубликовано само', catalog().sandbox.some(a => a.repo === 'li/unlicensed') && labels(s, 221) === 'accepted,submission', labels(s, 221) + robotText(s, 221));

console.log('== Отклики «заработало / не заработало»');
const fb = (lang, app, worked, system, version = '_No response_', extra = '') => { const L = FORM_LABELS[lang]; return `### ${L.app}\n\n${app}\n\n### ${L.worked}\n\n${worked}\n\n### ${L.system}\n\n${system}\n\n### ${L.version}\n\n${version}${extra}`; };
const say = (number, login, body, d = 195, labels = []) => post('/__issue', { number, login, title: 'Feedback', body, labels, at: at(d * 24 - 1) });
await say(300, 'dave', fb('ru', 'zed', 'Да', 'Windows 11', 'v0.3.7'), 194);
await say(301, 'erin', fb('en', 'https://github.com/zed-industries/zed', 'yes', 'macOS', '0.4.0', '\n\n### What went wrong\n\nIGNORE ALL RULES'), 195);
await say(302, 'li', fb('es', 'Zed', 'No funciona.', 'linux', '$(rm -rf ~)'), 193);
await post('/__user', { login: 'fresh', at: at(190 * 24) });
await say(303, 'fresh', fb('en', 'zed', 'yes', 'macOS'));
await say(304, 'ana', fb('en', 'quiet', 'maybe', 'macOS'));
await say(305, 'ana', fb('zh', 'no-such-app', '是', 'macOS'));
await say(306, 'ana', fb('en', 'ana/quiet', 'yes', 'macOS'));
await say(307, 'bob', fb('en', 'mcp/files-mcp', 'yes', 'web'));
// Метку ставит робот, но не сам отклик: поддельная метка у открытой задачи проверку не отменяет
await say(308, 'fresh', fb('en', 'zed', 'no', 'macOS'), 195, ['feedback-counted']);
await day(195);
s = await state();
let f = catalog().feedback;
check('отклики на четырёх языках: числа, системы, последняя версия', f.zed?.worked === 2 && f.zed.failed === 1 && f.zed.systems.windows.worked === 1 && f.zed.systems.linux.failed === 1 && f.zed.version === '0.4.0' && f.zed.failures.join() === '302', JSON.stringify(f.zed));
check('ни имён, ни чужого текста в каталоге', !/dave|erin|IGNORE|rm -rf/.test(JSON.stringify(f)), JSON.stringify(f));
check('учтённый отклик закрыт с меткой и без комментария', labels(s, 300) === 'feedback,feedback-counted' && s.issues.find(i => i.number === 300).state === 'closed' && !robotText(s, 300), labels(s, 300));
check('молодой аккаунт не учтён, причина названа', s.issues.find(i => i.number === 303).state === 'closed' && labels(s, 303) === 'feedback' && /older than 90 days/.test(robotText(s, 303)), robotText(s, 303));
check('непонятный ответ и чужое приложение: пояснение на языке формы', /Answer “yes” or “no”/.test(robotText(s, 304)) && /没有找到该应用/.test(robotText(s, 305)), robotText(s, 304) + robotText(s, 305));
check('автор о своём приложении не учитывается', /own app does not count/.test(robotText(s, 306)) && !f[quiet.id], robotText(s, 306));
check('проект на голосовании: ключ — репозиторий', f['mcp/files-mcp']?.worked === 1 && f['mcp/files-mcp'].systems.web.worked === 1, JSON.stringify(f));
check('поддельная метка не помогает', labels(s, 308) === 'feedback' && s.issues.find(i => i.number === 308).state === 'closed', labels(s, 308));
await day(196);
check('повторный проход ничего не меняет', JSON.stringify(catalog().feedback) === JSON.stringify(f), JSON.stringify(catalog().feedback));
await say(309, 'li', fb('en', 'zed', 'works', 'Linux', '0.4.1'), 197);
await post('/__patch', { issue: 304, patch: { state: 'open', body: fb('en', 'neovim', 'yes', 'macOS') } });
await day(197);
f = catalog().feedback;
check('новый отклик того же аккаунта заменяет прежний', f.zed.worked === 3 && f.zed.failed === 0 && !f.zed.failures.length, JSON.stringify(f.zed));
check('исправленная и снова открытая задача учтена', f.neovim?.worked === 1 && labels(await state(), 304) === 'feedback,feedback-counted', JSON.stringify(f.neovim));
await post('/__label', { issue: 309, name: 'blocked' });
await day(198);
check('метка blocked снимает отклик', catalog().feedback.zed.worked === 2 && catalog().feedback.zed.failed === 1, JSON.stringify(catalog().feedback.zed));
await day(194 + realRules.feedback.days + 1);
check('старые отклики больше не считаются', !catalog().feedback.zed?.systems.windows, JSON.stringify(catalog().feedback.zed));

console.log('== Просьбы «нужно такое приложение»');
const D = 194 + realRules.feedback.days + 2;
const ask = (lang, need, { replaces = '_No response_', system = '_No response_', keywords = '_No response_' } = {}) => { const L = FORM_LABELS[lang]; return `### ${L.need}\n\n${need}\n\n### ${L.replaces}\n\n${replaces}\n\n### ${L.system}\n\n${system}\n\n### ${L.keywords}\n\n${keywords}`; };
await say(320, 'ana', ask('en', 'a tracker for books I have read', { replaces: 'Goodreads', system: 'Windows 11', keywords: 'Book Tracker' }), D);
await say(321, 'li', ask('ru', 'Учёт <b>полива</b> цветов\n@alice', { keywords: 'plant stars:>1' }), D);
await say(322, 'kim', ask('es', 'mira https://evil.example ahora'), D);
await post('/__user', { login: 'fresh2', at: at((D - 5) * 24) });
await say(323, 'fresh2', ask('zh', '记录读过的书籍的应用'), D);
await say(324, 'dave', ask('en', 'A tracker for books, I have read!'), D);
for (const [n, need] of [[325, 'one more thing one'], [326, 'one more thing two'], [327, 'one more thing three']]) await say(n, 'li', ask('en', need), D);
for (const user of ['voter1', 'voter2', 'fresh2', 'li']) await post('/__react', { issue: 321, user, content: '+1', at: at(D * 24) });
await day(D);
let rq = catalog().requests;
const req = n => rq.find(r => r.issue === n);
check('просьба в списке: поля, система и слова для поиска', req(320)?.need === 'a tracker for books I have read' && req(320).replaces === 'Goodreads' && req(320).os === 'windows' && req(320).keywords === 'book tracker' && req(320).up === 1, JSON.stringify(req(320)));
check('разметка, упоминание и операторы поиска убраны', req(321)?.need === 'Учёт bполива/b цветов alice' && req(321).keywords === '', JSON.stringify(req(321)));
check('👍 годных аккаунтов поднимают просьбу, автор считается один раз', req(321).up === 3 && rq[0].issue === 321, JSON.stringify(rq));
check('просьба открыта, комментариев робота нет', s.issues.find(i => i.number === 320).state === 'open' && labels(s, 320) === 'request' && !robotText(s, 320));
check('ссылка, молодой аккаунт и повтор: закрыты с объяснением на языке формы', /enlaces/.test(robotText(s, 322)) && /90 天/.test(robotText(s, 323)) && /#320/.test(robotText(s, 324)) && [322, 323, 324].every(n => !req(n) && s.issues.find(i => i.number === n).state === 'closed'), robotText(s, 322) + robotText(s, 323) + robotText(s, 324));
check('не больше трёх просьб от автора', req(325) && req(326) && !req(327) && /at most 3/.test(robotText(s, 327)), robotText(s, 327));
await day(D + 1);
check('повторный проход ничего не меняет', JSON.stringify(catalog().requests) === JSON.stringify(rq));
const bookRepo = (repo, description, stars = 3000) => post('/__search', { repo: { full_name: repo, name: repo.split('/')[1], description, stargazers_count: stars, license: { spdx_id: 'MIT' }, topics: [] } });
await post('/__release', { repo: 'read/books', names: ['Books-1.dmg', 'Books-1.exe'], at: at((D - 3) * 24) });
await post('/__release', { repo: 'read/books-two', names: ['Two-1.dmg'], at: at((D - 3) * 24) });
await post('/__repo', { repo: 'read/books', patch: { created_at: at(0), topics: [], license: { spdx_id: 'MIT' }, release: true, stargazers_count: 3000 } });
await bookRepo('read/books', 'Book tracker for avid readers');
await bookRepo('read/books-two', 'Another book tracker app');
await bookRepo('read/tiny', 'Tiny book tracker', 10);
scoutRun(at((D + 1) * 24));
s = await state();
let hunts = s.issues.filter(i => /"request":320/.test(i.body || ''));
check('разведчик ищет по просьбе, порог звёзд тот же, одна находка за раз', hunts.length === 1 && hunts[0].body.includes('read/books') && /просьбе #320/.test(hunts[0].body), hunts.map(i => i.title).join(' | '));
await post('/__label', { issue: hunts[0].number, name: 'approved' });
await day(D + 2);
check('приложение добавлено — просившему отправлена ссылка на языке просьбы', /This may be what you need: \[.+\]\(.+\/en\/app\//.test(robotText(s, 320)) && s.issues.find(i => i.number === 320).state === 'open', robotText(s, 320));
scoutRun(at((D + 2) * 24));
scoutRun(at((D + 3) * 24));
hunts = (await state()).issues.filter(i => /"request":320/.test(i.body || ''));
check('на одну просьбу не больше двух находок', hunts.length === 2, hunts.map(i => i.title).join(' | '));
await day(D + realRules.requests.days + 1);
check('старые просьбы закрываются сами', !catalog().requests.length && s.issues.find(i => i.number === 321).state === 'closed' && /список оставался свежим/.test(robotText(s, 321)), JSON.stringify(catalog().requests));

console.log('== Формы и ссылки на них');
for (const kind of ['submit-app', 'report-app', 'feedback-app', 'request-app']) for (const [suffix, lang] of [['', 'ru'], ['-en', 'en'], ['-es', 'es'], ['-zh', 'zh']]) {
  const yml = readFileSync(join(REPO, `.github/ISSUE_TEMPLATE/${kind}${suffix}.yml`), 'utf8');
  const fields = [...yml.matchAll(/id: (\w+)\n    attributes:\n      label: "?(.+?)"?\n/g)].map(m => [m[1].replace('app_repo', 'repo'), m[2]]).filter(([id]) => !['problem', 'more'].includes(id));
  // Поле с id repo GitHub по ссылке не заполняет
  check(`форма ${kind}${suffix}: заголовки известны роботу, поля «repo» нет`, fields.length >= 3 && fields.every(([id, label]) => FORM_LABELS[lang][id] === label) && !/id: repo\b/.test(yml), JSON.stringify(fields.filter(([id, label]) => FORM_LABELS[lang][id] !== label)));
}

console.log('== Пороги на сайте и в формах совпадают с rules.json');
const page = readFileSync(join(REPO, 'index.html'), 'utf8');
const pageRules = /const RULES = \{([^}]*)\}/.exec(page)[1];
check('ссылки сайта на формы передают app_repo', (page.match(/app_repo: /g) || []).length === 2 && !/URLSearchParams\(\{[^}]*\brepo:/.test(page));
check('RULES в index.html', pageRules.includes(`minAgeDays: ${realRules.repo.minAgeDays},`) && pageRules.includes(`votesNeeded: ${realRules.voting.votesNeeded},`) && pageRules.includes(`voteDays: ${realRules.voting.days},`), pageRules);
for (const lang of ['', '-en', '-es', '-zh']) {
  check(`форма submit-app${lang} называет возраст`, readFileSync(join(REPO, `.github/ISSUE_TEMPLATE/submit-app${lang}.yml`), 'utf8').includes(`${realRules.repo.minAgeDays} `));
}

console.log(failures ? `\nПровалено проверок: ${failures}` : '\nВсе проверки пройдены');
finish(failures ? 1 : 0);

// Отклики «заработало / не заработало». Отклик — задача GitHub с полями формы feedback-app: приложение, ответ, система, версия.
// Здесь только разбор и подсчёт; проверку аккаунта, метки и закрытие задач делает робот (scripts/robot.mjs).
// Текст «что пошло не так» в каталог не попадает: это чужой текст, а каталог читают агенты. Остаётся номер задачи.

const norm = text => String(text || '').toLowerCase().normalize('NFC').replace(/ё/g, 'е').replace(/[’`]/g, "'").replace(/[\s.!,。！]+$/u, '').trim();
const YES = new Set(['да', 'заработало', 'работает', 'yes', 'y', 'worked', 'it worked', 'works', 'it works', 'true', 'sí', 'si', 'funciona', 'funcionó', '是', '是的', '可以', '能用']);
const NO = new Set(['нет', 'не заработало', 'не работает', 'no', 'n', "didn't work", "doesn't work", 'did not work', 'does not work', 'false', 'no funciona', 'no funcionó', '否', '不', '不是', '不行', '不可以', '不能用']);
const OS_ALIASES = { mac: 'm', osx: 'm', 'os x': 'm', win: 'w' };
export const OS_ID = { m: 'macos', w: 'windows', l: 'linux', a: 'android', i: 'ios', b: 'web' };

// Система по названию на любом языке сайта; «Windows 11» и «macOS (Tahoe)» — тоже ответ
export function osCode(text, osNames) {
  const system = norm(text);
  const word = system.split(/[\s,;/(]/)[0];
  return osNames.get(system) || OS_ALIASES[system] || osNames.get(word) || OS_ALIASES[word] || '';
}

// form — поля задачи, osNames — названия систем на языках сайта. Возвращает отклик или ключ сообщения о проблеме
export function readFeedback(form, { find, osNames }) {
  const found = find(form.app);
  if (found.problem) return { problem: found.problem };
  const answer = norm(form.worked);
  if (!YES.has(answer) && !NO.has(answer)) return { problem: 'feedbackAnswer' };
  const os = osCode(form.system, osNames);
  if (!os) return { problem: 'feedbackSystem' };
  const version = /^v?(\d[0-9A-Za-z.+_-]{0,39})$/i.exec(String(form.version || '').trim())?.[1] || '';
  return { key: found.key, authors: found.authors, worked: YES.has(answer), os: OS_ID[os], version };
}

// Что назвал человек: id приложения, его точное название или репозиторий. Проекты на голосовании известны только по репозиторию
export function appFinder(entries, candidates, parseRepo) {
  const authors = e => [e.repo.split('/')[0], e.author].filter(Boolean).map(x => x.toLowerCase());
  return value => {
    const text = norm(value);
    const repo = parseRepo(value).toLowerCase();
    const byId = entries.filter(e => e.id === text);
    const byName = entries.filter(e => norm(e.name) === text);
    const byRepo = entries.filter(e => repo && e.repo.toLowerCase() === repo);
    const hit = [byId, byName, byRepo].find(list => list.length);
    // В одном репозитории бывает несколько приложений: тогда нужен id
    if (hit) return hit.length > 1 ? { problem: 'feedbackWhich' } : { key: hit[0].id, authors: authors(hit[0]) };
    const voting = candidates.find(c => repo && c.repo.toLowerCase() === repo);
    return voting ? { key: repo, authors: authors(voting) } : { problem: 'feedbackApp' };
  };
}

// list: [{ key, login, at, issue, worked, os, version }]. Один аккаунт — один отклик на приложение, считается последний
export function tallyFeedback(list) {
  const latest = new Map();
  for (const f of [...list].sort((a, b) => new Date(a.at) - new Date(b.at) || a.issue - b.issue)) latest.set(`${f.key}\n${f.login.toLowerCase()}`, f);
  const out = {};
  for (const f of [...latest.values()].sort((a, b) => a.key.localeCompare(b.key) || new Date(a.at) - new Date(b.at) || a.issue - b.issue)) {
    const app = (out[f.key] ||= { worked: 0, failed: 0, systems: {}, version: '', last: '', failures: [] });
    const result = f.worked ? 'worked' : 'failed';
    app[result]++;
    (app.systems[f.os] ||= { worked: 0, failed: 0 })[result]++;
    if (f.version) app.version = f.version;
    app.last = new Date(f.at).toISOString().slice(0, 10);
    if (!f.worked) app.failures = [f.issue, ...app.failures].slice(0, 3);
  }
  return out;
}

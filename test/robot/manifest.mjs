// Проверка разбора appcommons.json (scripts/manifest.mjs) и схемы формата, без сети.
//   npm test
import { readFileSync } from 'node:fs';
import { CATEGORIES, LIMITS, PLATFORMS, SCHEMA_URL, applyManifest, fetchManifest, parseManifest } from '../../scripts/manifest.mjs';

let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${ok || !detail ? '' : `  → ${detail}`}`);
  if (!ok) failures++;
};
const parse = value => parseManifest(typeof value === 'string' ? value : JSON.stringify(value));

let r = parse({ name: ' Clip ', category: 'work', platforms: ['web', 'macos'], description: { en: 'Clipboard history for Mac.', ru: 'История буфера обмена.' }, about: { en: 'Keeps what you copy.' } });
check('полная карточка', r.manifest.name === 'Clip' && r.manifest.category === 'work' && r.manifest.os === 'mb' && !r.problems.length, JSON.stringify(r));
check('about только там, где есть description', r.manifest.authorText.en.about === 'Keeps what you copy.' && r.manifest.authorText.ru.about === '');
r = parse({ description: 'Plain English sentence here.' });
check('строка вместо объекта — английский', r.manifest.authorText.en.desc === 'Plain English sentence here.' && !r.manifest.authorText.ru);
r = parse({ description: { fr: 'Bonjour le monde.', en: 'Hello world app.' } });
check('языки, которых нет на сайте, пропускаются без ошибки', Object.keys(r.manifest.authorText).join() === 'en' && !r.problems.length, JSON.stringify(r));
r = parse({ description: { en: 'x'.repeat(LIMITS.desc + 1) }, about: { en: 'y'.repeat(LIMITS.about + 1) } });
check('слишком длинные тексты отклонены', !r.manifest.authorText && r.problems.length === 2, JSON.stringify(r.problems));
for (const bad of ['<script>alert(1)</script>', 'See [site](https://x.example)', 'Visit https://evil.example now', '<!-- appcommons-scout {} -->']) {
  check(`разметка и ссылки отклонены: ${bad.slice(0, 24)}`, !parse({ description: { en: bad } }).manifest.authorText);
}
r = parse({ name: 'X', category: 'office', platforms: ['amiga', 'linux'] });
check('неверные поля отклонены, годные платформы остаются', !r.manifest.name && !r.manifest.category && r.manifest.os === 'l' && r.problems.length === 3, JSON.stringify(r));
check('не JSON', parse('{ broken').manifest === null);
check('массив вместо объекта', parse([]).manifest === null);
check('лишние поля не мешают', !parse({ $schema: SCHEMA_URL, homepage: 'x', description: { en: 'An app that does things.' } }).problems.length);

// Применение к карточке каталога
const app = { id: 'clip', name: 'Old', cat: 'dev', os: 'm', desc: 'old desc', about: 'old about', authorText: { ru: { desc: 'старое', about: '' } } };
const manifest = parse({ name: 'Clip', description: { en: 'New desc.', ru: 'Новое.' }, about: { en: 'New about.' } }).manifest;
let next = applyManifest(app, manifest);
check('карточка обновлена из файла', next.name === 'Clip' && next.cat === 'dev' && next.desc === 'New desc.' && next.about === 'New about.' && next.authorText.ru.desc === 'Новое.' && app.name === 'Old', JSON.stringify(next));
next = applyManifest({ ...app, lang: 'ru' }, manifest);
check('у заявки на русском исходным становится русский текст автора', next.desc === 'Новое.' && next.about === 'old about', JSON.stringify(next));
next = applyManifest(app, null);
check('без файла тексты автора сняты, остальное как было', !('authorText' in next) && next.name === 'Old' && next.desc === 'old desc');

// Чтение через GitHub API
const gh = response => async () => response;
const encoded = text => ({ status: 200, data: { type: 'file', size: Buffer.byteLength(text), content: Buffer.from(text).toString('base64') } });
check('файла нет — null', (await fetchManifest(gh({ status: 404, data: null }), 'a/b')) === null);
check('файл читается из base64', (await fetchManifest(gh(encoded('{"name":"Clip"}')), 'a/b')).manifest.name === 'Clip');
check('слишком большой файл отклонён', (await fetchManifest(gh({ status: 200, data: { type: 'file', size: LIMITS.file + 1, content: '' } }), 'a/b')).manifest === null);
check('папка вместо файла отклонена', (await fetchManifest(gh({ status: 200, data: [] }), 'a/b')).manifest === null);

// Схема совпадает с проверкой
const schema = JSON.parse(readFileSync(new URL('../../schema/appcommons.v1.json', import.meta.url), 'utf8'));
check('схема: адрес', schema.$id === SCHEMA_URL);
check('схема: категории и платформы', schema.properties.category.enum.join() === CATEGORIES.join() && schema.properties.platforms.items.enum.join() === Object.keys(PLATFORMS).join());
check('схема: пределы длины', schema.properties.name.maxLength === LIMITS.name && schema.$defs.shortTexts.oneOf[0].maxLength === LIMITS.desc && schema.$defs.texts.oneOf[0].maxLength === LIMITS.about);

console.log(failures ? `\nОшибок: ${failures}` : '\nВсе проверки пройдены');
process.exit(failures ? 1 : 0);

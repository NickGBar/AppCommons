// appcommons.json — карточка приложения, которую автор кладёт в корень своего репозитория.
// Разведчик берёт из неё поля для находки, робот раз в сутки обновляет по ней карточку в каталоге.
// Так автор сам ведёт название, категорию, платформы и описания на любых языках сайта: без заявок и без переводчика.
// Формат описан JSON-схемой schema/appcommons.v1.json, на сайте она лежит по адресу SCHEMA_URL.
//
// Файл пишет кто угодно, поэтому всё проверяем: неизвестные поля и языки пропускаем, слишком длинный текст,
// HTML и ссылки отклоняем. Ошибки не мешают остальному: годные поля применяются, о прочих робот пишет в журнал.

export const MANIFEST_FILE = 'appcommons.json';
export const SCHEMA_URL = 'https://nickgbar.github.io/AppCommons/schema/appcommons.v1.json';
export const LANGS = ['ru', 'en', 'es', 'zh'];
export const CATEGORIES = ['dev', 'design', 'work', 'media', 'privacy', 'ai', 'games'];
// Платформы в файле → буквы, которыми каталог хранит их в поле os
export const PLATFORMS = { macos: 'm', windows: 'w', linux: 'l', android: 'a', ios: 'i', web: 'b' };
export const LIMITS = { name: 40, desc: 90, about: 600, file: 64 * 1024 };

const oneLine = value => String(value ?? '').replace(/\s+/g, ' ').trim();
const MARKUP = /<\/?[a-z!][^>]*>|\]\(|```|https?:\/\//i;

// Текст на нескольких языках: { "en": "…", "ru": "…" } или просто строка (тогда это английский)
function texts(value, field, max, problems) {
  const map = typeof value === 'string' ? { en: value } : value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  if (!map) { problems.push(`${field}: нужен объект { "en": "…", "ru": "…" } или строка`); return {}; }
  const out = {};
  for (const [lang, raw] of Object.entries(map)) {
    if (!LANGS.includes(lang)) continue; // языки, которых нет на сайте, просто пропускаем
    const text = oneLine(raw);
    if (typeof raw !== 'string' || !text) problems.push(`${field}.${lang}: пустой текст`);
    else if (text.length > max) problems.push(`${field}.${lang}: длиннее ${max} символов`);
    else if (MARKUP.test(text)) problems.push(`${field}.${lang}: без HTML, Markdown и ссылок`);
    else out[lang] = text;
  }
  return out;
}

// Разбор и проверка. Возвращает только проверенные поля и список проблем на русском для журнала робота.
export function parseManifest(raw) {
  const problems = [];
  let data = raw;
  if (typeof raw === 'string') {
    try { data = JSON.parse(raw); } catch (error) { return { manifest: null, problems: [`не JSON: ${error.message}`] }; }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { manifest: null, problems: ['ожидается объект JSON'] };
  const manifest = {};
  if ('name' in data) {
    const name = oneLine(data.name);
    if (name.length < 2 || name.length > LIMITS.name || MARKUP.test(name)) problems.push(`name: от 2 до ${LIMITS.name} символов, без разметки`);
    else manifest.name = name;
  }
  if ('category' in data) {
    if (CATEGORIES.includes(data.category)) manifest.category = data.category;
    else problems.push(`category: одна из ${CATEGORIES.join(', ')}`);
  }
  if ('platforms' in data) {
    const list = Array.isArray(data.platforms) ? data.platforms : [];
    const known = list.filter(p => p in PLATFORMS);
    if (!known.length || known.length !== list.length) problems.push(`platforms: список из ${Object.keys(PLATFORMS).join(', ')}`);
    if (known.length) manifest.os = Object.values(PLATFORMS).filter(code => known.some(p => PLATFORMS[p] === code)).join('');
  }
  const desc = 'description' in data ? texts(data.description, 'description', LIMITS.desc, problems) : {};
  const about = 'about' in data ? texts(data.about, 'about', LIMITS.about, problems) : {};
  // Язык считается переведённым, когда для него есть description. about без description не используем.
  const authorText = Object.fromEntries(LANGS.filter(lang => desc[lang]).map(lang => [lang, { desc: desc[lang], about: about[lang] || '' }]));
  for (const lang of Object.keys(about)) if (!desc[lang]) problems.push(`about.${lang}: без description.${lang} не используется`);
  if (Object.keys(authorText).length) manifest.authorText = authorText;
  return { manifest, problems };
}

// Файл из репозитория через GitHub API. null — файла нет; { manifest: null, problems } — файл есть, но испорчен.
export async function fetchManifest(gh, slug) {
  const { status, data } = await gh(`/repos/${slug}/contents/${MANIFEST_FILE}`, { allow: [404] });
  if (status === 404 || !data) return null;
  if (data.type !== 'file' || typeof data.content !== 'string') return { manifest: null, problems: [`${MANIFEST_FILE} не файл`] };
  if (data.size > LIMITS.file) return { manifest: null, problems: [`${MANIFEST_FILE} больше ${LIMITS.file / 1024} КБ`] };
  return parseManifest(Buffer.from(data.content, 'base64').toString('utf8'));
}

// Карточка каталога с учётом файла автора. Без файла поля автора снимаются, остальное не трогаем.
export function applyManifest(app, manifest) {
  const next = { ...app };
  delete next.authorText;
  if (!manifest) return next;
  if (manifest.name) next.name = manifest.name;
  if (manifest.category) next.cat = manifest.category;
  if (manifest.os) next.os = manifest.os;
  if (manifest.authorText) {
    next.authorText = manifest.authorText;
    // Текст автора на языке карточки (у находок английский, у заявок язык формы) становится исходным:
    // по нему переводит робот, и его видят языки, для которых перевода нет
    const base = manifest.authorText[app.lang || 'en'] || manifest.authorText.en;
    if (base) {
      next.desc = base.desc;
      if (base.about) next.about = base.about;
    }
  }
  return next;
}

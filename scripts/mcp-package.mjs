// Пакет MCP-сервера в npm или PyPI: какая версия последняя, как его запустить и правда ли он собран
// из того репозитория, который указан в заявке. Робот (scripts/robot.mjs) проверяет так записи с kind: "mcp-server"
// вместо релиза на GitHub и раз в сутки обновляет версию.
//
// Пакет принимается, только если в его описании есть ссылка на этот же репозиторий на GitHub. Иначе любой мог бы
// выдать чужой пакет за сервер из хорошего репозитория.
//
// Источники открытые, без ключей: registry.npmjs.org/<имя>/latest и pypi.org/pypi/<имя>/json.
// Адреса можно подменить (APPCOMMONS_NPM_URL, APPCOMMONS_PYPI_URL), так делают тесты.
//
// Модуль нужен и MCP-серверу (check_submission), в том числе в Cloudflare, поэтому без модулей Node.

export const REGISTRIES = ['npm', 'pypi'];
const ENV = globalThis.process?.env || {};
const NPM = (ENV.APPCOMMONS_NPM_URL || 'https://registry.npmjs.org').replace(/\/+$/, '');
const PYPI = (ENV.APPCOMMONS_PYPI_URL || 'https://pypi.org').replace(/\/+$/, '');
const UA = { 'User-Agent': 'appcommons-robot', Accept: 'application/json' };

const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Ссылка именно на этот репозиторий, а не на соседний с похожим началом имени
export const linksRepo = (text, repo) => new RegExp(`github\\.com/${escape(repo)}(?![\\w.-])`, 'i').test(text || '');

// Допустимые имена: те же правила, что у самих реестров. Имя потом попадает в команду запуска,
// поэтому всё остальное отбрасывается здесь, а MCP-сервер проверяет его ещё раз (scripts/mcp-core.mjs).
export const NPM_NAME = /^(@[a-z0-9][a-z0-9._-]{0,100}\/)?[a-z0-9][a-z0-9._-]{0,100}$/;
export const PYPI_NAME = /^[A-Za-z0-9]([A-Za-z0-9._-]{0,100}[A-Za-z0-9])?$/;
export const VERSION = /^[0-9][0-9A-Za-z.+-]{0,63}$/;

// «npm:@scope/name», «pypi:name», адрес страницы пакета или просто «@scope/name» (это всегда npm)
export function parsePackage(text) {
  const value = String(text || '').trim();
  const pick = (registry, name) => {
    const clean = String(name || '').replace(/\/+$/, '');
    return (registry === 'npm' ? NPM_NAME : PYPI_NAME).test(clean) ? { registry, name: clean } : null;
  };
  let m = /^(npm|pypi)\s*:\s*(\S+)$/i.exec(value);
  if (m) return pick(m[1].toLowerCase(), m[2]);
  m = /^(?:https?:\/\/)?(?:www\.)?npmjs\.com\/package\/(\S+?)\/?$/i.exec(value);
  if (m) return pick('npm', decodeURIComponent(m[1]));
  m = /^(?:https?:\/\/)?pypi\.org\/project\/([^/\s]+)\/?$/i.exec(value);
  if (m) return pick('pypi', m[1]);
  if (value.startsWith('@')) return pick('npm', value);
  return null;
}

async function getJSON(url) {
  const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(20000) });
  // 4xx — такого пакета нет. 429, 5xx и обрыв связи — сбой реестра: это ошибка, а не «пакет пропал»
  if (res.status >= 400 && res.status < 500 && res.status !== 429) return null;
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}

const npmBin = (doc, name) => {
  const bin = doc.bin;
  if (typeof bin === 'string') return name.split('/').pop();
  const keys = Object.keys(bin && typeof bin === 'object' ? bin : {});
  if (!keys.length) return '';
  // Команда с именем пакета, иначе первая: её и запускаем, явно указывая имя
  const own = name.split('/').pop();
  return keys.includes(own) ? own : keys[0];
};

async function npmFacts(name, repo, version) {
  const doc = await getJSON(`${NPM}/${name.replace('/', '%2F')}/${version || 'latest'}`);
  if (!doc?.version) return { missing: true };
  const repoUrl = typeof doc.repository === 'string' ? doc.repository : doc.repository?.url;
  // «github:owner/name» и «owner/name» в поле repository npm понимает как GitHub
  const text = [repoUrl, doc.homepage, doc.bugs?.url].filter(Boolean).join(' ')
    .replace(/(^|\s)(?:github:)?([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)(?=\s|$)/g, '$1https://github.com/$2');
  const bin = npmBin(doc, name);
  return {
    registry: 'npm',
    package: name,
    version: String(doc.version),
    deprecated: Boolean(doc.deprecated),
    linked: linksRepo(text.replace(/\.git(?=\s|$|#)/g, ''), repo),
    bin,
    runnable: Boolean(bin),
    integrity: /^sha512-[A-Za-z0-9+/=]+$/.test(doc.dist?.integrity || '') ? doc.dist.integrity : '',
  };
}

// Файл PyPI, который ставится на компьютер: wheel, а если его нет, архив с исходниками. В них может лежать разный код,
// поэтому сумма и проверка (scripts/mcp-access.mjs) относятся к одному и тому же файлу. sure: false — у пакета несколько
// wheel или он собран под одну систему, и какой достанется пользователю, заранее не известно.
export function pypiFile(urls) {
  const files = (Array.isArray(urls) ? urls : []).filter(f => !f.yanked);
  const wheels = files.filter(f => f.packagetype === 'bdist_wheel');
  const file = wheels.find(f => /-none-any\.whl$/.test(f.filename || '')) || wheels[0] || files.find(f => f.packagetype === 'sdist') || files[0];
  return { file, sure: wheels.length ? wheels.length === 1 && /-none-any\.whl$/.test(file.filename || '') : file?.packagetype === 'sdist' };
}

async function pypiFacts(name, repo, version) {
  const doc = await getJSON(`${PYPI}/pypi/${encodeURIComponent(name)}${version ? `/${encodeURIComponent(version)}` : ''}/json`);
  const info = doc?.info;
  if (!info?.version) return { missing: true };
  const { file } = pypiFile(doc.urls);
  const text = [info.home_page, info.project_url, info.download_url, ...Object.values(info.project_urls || {})].filter(Boolean).join(' ');
  return {
    registry: 'pypi',
    package: info.name || name,
    version: String(info.version),
    deprecated: Boolean(info.yanked) || !file,
    linked: linksRepo(text.replace(/\.git(?=\s|$|#)/g, ''), repo),
    bin: '',
    runnable: true,
    sha256: /^[0-9a-f]{64}$/.test(file?.digests?.sha256 || '') ? file.digests.sha256 : '',
  };
}

// Сведения о пакете для репозитория repo (owner/name): о последней версии или о точной version. Нет пакета — { missing: true }, сбой сети — ошибка.
export async function packageFacts({ registry, name, version }, repo) {
  if (registry === 'npm') return npmFacts(name, repo, version);
  if (registry === 'pypi') return pypiFacts(name, repo, version);
  return { missing: true };
}

// Что не так с пакетом: те же ключи, что у остальных проблем заявки (scripts/robot-i18n.mjs)
export function packageProblems(facts, pkg) {
  if (facts.missing) return [['packageMissing', { name: pkg.name, registry: pkg.registry }]];
  const out = [];
  if (facts.deprecated) out.push(['packageDeprecated', { name: pkg.name }]);
  if (!facts.linked) out.push(['packageRepo', { name: pkg.name }]);
  if (!facts.runnable) out.push(['packageCommand', { name: pkg.name }]);
  return out;
}

// Запись для каталога: только проверенные поля
export const mcpEntry = facts => ({
  registry: facts.registry,
  package: facts.package,
  version: facts.version,
  ...(facts.bin && { bin: facts.bin }),
  ...(facts.integrity && { integrity: facts.integrity }),
  ...(facts.sha256 && { sha256: facts.sha256 }),
});

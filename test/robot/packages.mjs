// Проверка поиска пакетов Homebrew, winget, Scoop и Flathub (scripts/packages.mjs), без сети: источники подменены.
//   npm test
import { catalogApps, choose, evidence, findPackages, installCommands, safePackages } from '../../scripts/packages.mjs';

let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${ok || !detail ? '' : `  → ${detail}`}`);
  if (!ok) failures++;
};
const ALL = ['macOS', 'Windows', 'Linux'];
const app = (id, name, repo, extra = {}) => ({ id, name, repo, homepages: [], platforms: ALL, ...extra });

/* ---------- Доказательства ---------- */

const zed = app('zed', 'Zed', 'zed-industries/zed', { homepages: ['https://zed.dev'] });
check('ссылка на репозиторий', evidence(zed, { text: 'https://github.com/zed-industries/zed/releases/download/v1/Zed.dmg' }) === 'repo');
check('соседний репозиторий с тем же началом имени не считается', evidence(zed, { text: 'https://github.com/zed-industries/zed-extensions/releases' }) === null);
check('сайт и название совпадают', evidence(zed, { homepages: ['https://www.zed.dev/'], names: ['Zed'] }) === 'homepage');
check('поддомен официального сайта тоже годится', evidence(zed, { text: 'url: https://cdn.zed.dev/Zed.dmg', names: ['zed'] }) === 'homepage');
check('сайт совпал, а название нет', evidence(zed, { homepages: ['https://zed.dev'], names: ['Zed Preview Tools'] }) === null);
check('название совпало, а сайт чужой', evidence(zed, { homepages: ['https://zed.example'], names: ['Zed'] }) === null);
const onGithub = app('tool', 'Tool', 'someone/tool', { homepages: ['https://someone.github.io/tool'] });
check('хостинг кода не считается сайтом приложения', evidence(onGithub, { homepages: ['https://other.github.io/'], names: ['tool'] }) === null);
const chromium = app('ungoogled-chromium', 'Ungoogled Chromium', 'ungoogled-software/ungoogled-chromium');
check('репозиторий сборки под одну систему', evidence(chromium, { text: 'https://github.com/ungoogled-software/ungoogled-chromium-windows/releases', names: ['ungoogled-chromium'] }) === 'repo');
const mattermost = app('mattermost', 'Mattermost', 'mattermost/desktop', { homepages: ['https://mattermost.com'] });
check('общее имя репозитория (desktop) не считается названием', evidence(mattermost, { homepages: ['https://mattermost.com'], names: ['Desktop'] }) === null);

/* ---------- Выбор из нескольких ---------- */

const godot = app('godot', 'Godot', 'godotengine/godot');
let pick = choose(godot, [
  { id: 'godot-mono', names: ['godot-mono'], via: 'repo' },
  { id: 'godot', names: ['godot'], via: 'repo' },
  { id: 'godot@3', names: ['godot@3'], via: 'repo' },
]);
check('точное название важнее варианта', pick?.id === 'godot', JSON.stringify(pick));
pick = choose(godot, [{ id: 'godot-beta', names: ['godot'], via: 'repo' }, { id: 'godot-nightly', names: ['godot'], via: 'repo' }]);
check('бета и ночные сборки пропускаются', pick === null, JSON.stringify(pick));
pick = choose(godot, [{ id: 'godot', names: ['godot'], via: 'homepage' }, { id: 'godot-engine', names: ['x'], via: 'repo' }]);
check('ссылка на репозиторий важнее совпадения сайта', pick?.id === 'godot-engine');
check('без доказательства ничего', choose(godot, [{ id: 'godot', names: ['godot'], via: null }]) === null);

/* ---------- Весь поиск на подменённых источниках ---------- */

const brew = [
  { id: 'zed', kind: 'cask', prefer: 0, names: ['zed', 'Zed'], text: 'https://github.com/zed-industries/zed/releases/download/v1/Zed.dmg https://zed.dev', homepages: ['https://zed.dev'] },
  { id: 'zed@preview', kind: 'cask', prefer: 0, names: ['zed@preview'], text: 'https://github.com/zed-industries/zed/releases', homepages: ['https://zed.dev'] },
  { id: 'zed', kind: 'formula', prefer: 1, names: ['zed'], text: 'https://github.com/someone-else/zed', homepages: [] },
  { id: 'neovim', kind: 'formula', prefer: 1, names: ['neovim', 'nvim'], text: 'https://github.com/neovim/neovim/archive/v1.tar.gz', homepages: ['https://neovim.io'] },
];
const winget = [
  { id: 'ZedIndustries.Zed', name: 'Zed', moniker: 'zed', version: '1.0' },
  { id: 'ZedIndustries.Zed.Preview', name: 'Zed Preview', moniker: '', version: '1.1' },
  { id: 'Someone.Zed', name: 'Zed', moniker: '', version: '9' },
  { id: 'Neovim.Neovim', name: 'Neovim', moniker: 'nvim', version: '0.1' },
];
const manifests = {
  'ZedIndustries.Zed': { text: 'InstallerUrl: https://github.com/zed-industries/zed/releases/download/v1/Zed.exe', homepages: [] },
  'Someone.Zed': { text: 'PackageUrl: https://zed.example', homepages: ['https://zed.example'] },
  'Neovim.Neovim': { text: 'InstallerUrl: https://github.com/neovim/neovim/releases/download/v0.1/nvim-win64.msi', homepages: [] },
};
const scoop = { main: new Set(['neovim']), extras: new Set(['zed', 'zed-nightly']) };
const scoopFiles = {
  'main/neovim': { homepage: 'https://neovim.io', url: 'https://github.com/neovim/neovim/releases/download/v1/nvim-win64.zip' },
  'extras/zed': { homepage: 'https://zed.dev', architecture: { '64bit': { url: 'https://github.com/zed-industries/zed/releases/download/v1/zed.zip' } } },
};
const flathub = {
  async search(query) {
    if (query === 'Neovim') return [{ app_id: 'io.neovim.nvim', name: 'Neovim', verification_verified: false }];
    if (query === 'Zed') return [{ app_id: 'dev.zed.Zed', name: 'Zed', verification_verified: true, verification_login_provider: 'github', verification_login_name: 'zed-industries' }];
    return [];
  },
  appstream: async id => (id === 'io.neovim.nvim' ? { urls: { homepage: 'https://neovim.io', vcs_browser: 'https://github.com/neovim/neovim' } } : { urls: {} }),
};
let failWinget = false;
const sources = { brew: async () => brew, winget: async () => winget, scoop: async () => scoop, flathub };
// Манифесты winget и Scoop packages.mjs скачивает сам: в тесте fetch отвечает из таблиц выше
const run = async (apps, opts = {}) => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async url => {
    const scoopHit = /ScoopInstaller\/(Main|Extras)\/HEAD\/bucket\/(.+)\.json$/.exec(url);
    if (scoopHit) {
      const body = scoopFiles[`${scoopHit[1].toLowerCase()}/${scoopHit[2]}`];
      return new Response(body ? JSON.stringify(body) : 'not found', { status: body ? 200 : 404 });
    }
    const wingetHit = /winget-pkgs\/master\/manifests\/.\/(.+)\/[^/]+\/([^/]+?)(\.locale\.[^.]+|\.installer)?\.yaml$/.exec(url);
    if (wingetHit) {
      const id = wingetHit[2];
      if (id === 'Neovim.Neovim' && failWinget) return new Response('bad gateway', { status: 502 });
      const m = manifests[id] || { text: '' };
      return new Response(wingetHit[3] ? m.text : 'DefaultLocale: en-US', { status: 200 });
    }
    throw new Error(`unexpected fetch ${url}`);
  };
  try {
    return await findPackages(apps, { sources, log: () => {}, ...opts });
  } finally {
    globalThis.fetch = originalFetch;
  }
};

const neovim = app('neovim', 'Neovim', 'neovim/neovim', { homepages: ['https://neovim.io'] });
let found = await run([zed, neovim]);
check('Homebrew: cask с ссылкой на репозиторий, а не чужая формула', found['zed-industries/zed']?.brew?.id === 'zed' && found['zed-industries/zed'].brew.kind === 'cask', JSON.stringify(found['zed-industries/zed']));
check('Homebrew: формула', found['neovim/neovim']?.brew?.kind === 'formula');
check('winget: проверенный пакет, а не однофамилец и не Preview', found['zed-industries/zed']?.winget?.id === 'ZedIndustries.Zed', JSON.stringify(found['zed-industries/zed']));
check('Scoop: бакет extras в идентификаторе', found['zed-industries/zed']?.scoop?.id === 'extras/zed' && found['neovim/neovim']?.scoop?.id === 'neovim');
check('Flathub: подтверждённый разработчик с тем же GitHub-аккаунтом', found['zed-industries/zed']?.flatpak?.id === 'dev.zed.Zed');
check('Flathub: репозиторий в описании', found['neovim/neovim']?.flatpak?.id === 'io.neovim.nvim');

const macOnly = app('zed', 'Zed', 'zed-industries/zed', { platforms: ['macOS'] });
found = await run([macOnly]);
check('пакеты только для систем приложения', found['zed-industries/zed']?.brew && !found['zed-industries/zed'].winget && !found['zed-industries/zed'].flatpak, JSON.stringify(found));

const previous = { 'neovim/neovim': { winget: { id: 'Neovim.Neovim', via: 'repo' }, brew: { id: 'old', kind: 'formula', via: 'repo' } } };
found = await run([neovim], { sources: { ...sources, brew: async () => { throw new Error('HTTP 503'); } }, previous });
check('источник не ответил: прежние данные остаются', found['neovim/neovim']?.brew?.id === 'old');
failWinget = true;
found = await run([neovim], { previous });
failWinget = false;
check('манифест не скачался: прежний пакет остаётся', found['neovim/neovim']?.winget?.id === 'Neovim.Neovim', JSON.stringify(found['neovim/neovim']));
found = await run([neovim], { sources: { ...sources, brew: async () => [] }, previous });
check('источник ответил, пакета больше нет: запись снята', !found['neovim/neovim']?.brew);

/* ---------- Команды и защита от подмены ---------- */

const cmds = installCommands({
  brew: { id: 'zed', kind: 'cask' }, winget: { id: 'ZedIndustries.Zed' }, scoop: { id: 'extras/zed' }, flatpak: { id: 'dev.zed.Zed' },
});
check('команды установки', cmds.map(c => c.command).join(' | ') === 'brew install --cask zed | winget install --id ZedIndustries.Zed --exact | scoop bucket add extras; scoop install extras/zed | flatpak install flathub dev.zed.Zed', cmds.map(c => c.command).join(' | '));
check('формула ставится и на Linux', installCommands({ brew: { id: 'neovim', kind: 'formula' } })[0].platforms.join() === 'macOS,Linux');
const evil = safePackages({ brew: { id: 'x; rm -rf ~', kind: 'cask' }, winget: { id: 'A.B && curl evil' }, scoop: { id: 'other/zed' }, flatpak: { id: 'zed' } });
check('опасные и чужие идентификаторы отброшены', !Object.keys(evil).length, JSON.stringify(evil));
check('неизвестный вид пакета Homebrew отброшен', !installCommands({ brew: { id: 'zed', kind: 'tap' } }).length);

/* ---------- Список приложений ---------- */

const html = `
  const APPS = [
    { id: 'zed', name: 'Zed', cat: 'dev', repo: 'zed-industries/zed', stars: 1, lic: 'GPL-3.0' },
  ];
  const DETAILS = {
    zed: { os: 'ml', about: 'x' },
  };
  const LINKS = {
    zed: { site: 'https://zed.dev/download' },
  };
`;
const list = catalogApps(html, { picks: [{ id: 'pick', name: 'Pick', repo: 'a/pick', os: 'w' }, { id: 'dup', name: 'Dup', repo: 'zed-industries/zed', os: 'w' }] }, { 'zed-industries/zed': 'https://zed.dev' });
check('встроенные приложения и находки, без повторов', list.map(a => a.id).join() === 'zed,pick', JSON.stringify(list));
check('системы и сайты приложения', list[0].platforms.join() === 'macOS,Linux' && list[0].homepages.join() === 'https://zed.dev,https://zed.dev/download' && list[1].platforms.join() === 'Windows', JSON.stringify(list));

if (failures) {
  console.log(`\nНе пройдено: ${failures}`);
  process.exit(1);
}
console.log('\nВсе проверки пройдены');

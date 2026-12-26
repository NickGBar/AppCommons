// Поля карточки из данных репозитория: категория, название, цвет, описание одной строкой.
// Общее у двух разведчиков: приложений (scripts/scout.mjs) и MCP-серверов (scripts/scout-mcp.mjs).

// Категория по темам и описанию репозитория. Мейнтейнер всё равно смотрит её перед одобрением.
const CAT_HINTS = {
  dev: ['editor', 'ide', 'terminal', 'git', 'developer-tools', 'devtools', 'api-client', 'database', 'programming', 'docker', 'kubernetes', 'http-client'],
  design: ['design', 'graphics', 'image-editor', 'drawing', 'painting', 'photo', 'photography', '3d', 'svg', 'vector', 'diagram', 'whiteboard', 'pixel-art', 'animation'],
  work: ['productivity', 'notes', 'note-taking', 'markdown', 'office', 'pdf', 'todo', 'tasks', 'calendar', 'knowledge-base', 'writing', 'email', 'rss', 'reader', 'time-tracking'],
  media: ['video', 'audio', 'music', 'player', 'media', 'podcast', 'streaming', 'video-editor', 'screen-recorder', 'youtube', 'ebook', 'comics', 'manga'],
  privacy: ['privacy', 'security', 'password-manager', 'encryption', 'vpn', 'proxy', 'sync', 'file-sharing', 'backup', 'messenger', 'p2p', 'e2ee', 'firewall', 'adblock'],
  ai: ['ai', 'llm', 'machine-learning', 'chatgpt', 'gpt', 'stable-diffusion', 'llama', 'openai', 'whisper', 'deep-learning', 'ollama', 'chatbot', 'agent', 'claude', 'copilot'],
  games: ['game', 'games', 'gaming', 'emulator', 'game-engine', 'minecraft', 'roguelike', 'launcher'],
};
export const CAT_GLYPH = { dev: 'code', design: 'brush', work: 'note', media: 'play', privacy: 'shield', ai: 'sparkle', games: 'gamepad' };
const COLORS = ['blue', 'purple', 'pink', 'orange', 'yellow', 'green', 'teal']; // id из PALETTE, без графитового

// fallback: категория, если ничего не совпало
export const guessCategory = (repo, fallback = 'work') => {
  const words = new Set(String(repo.description || '').toLowerCase().split(/[^a-z0-9-]+/));
  let best = fallback;
  let bestScore = 0;
  for (const [cat, hints] of Object.entries(CAT_HINTS)) {
    const score = hints.reduce((n, h) => n + (repo.topics?.includes(h) ? 2 : 0) + (words.has(h) ? 1 : 0), 0);
    if (score > bestScore) { best = cat; bestScore = score; }
  }
  return best;
};
// Название из имени репозитория: clash-verge-rev → Clash Verge Rev, drawio-desktop → Drawio
export const prettyName = repoName => {
  const words = repoName.split(/[-_.]+/).filter(Boolean);
  const core = words.length > 1 && /^(desktop|app|gui|client)$/i.test(words[words.length - 1]) ? words.slice(0, -1) : words;
  return core.map(w => (/[A-Z]/.test(repoName) ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(' ').slice(0, 40);
};
export const colorFor = slug => COLORS[[...slug].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7) % COLORS.length];
// Описание репозитория пишет кто угодно: одна строка (своё поле «### …» не подсунуть),
// без HTML-комментариев (метку разведчика не подделать) и без упоминаний @человека
export const oneLine = (text, max) => {
  const line = String(text || '').replace(/<!--|-->/g, '').replace(/@(?=\w)/g, '@\u200b').replace(/\s+/g, ' ').trim();
  if (line.length <= max) return line;
  const cut = line.slice(0, max - 1);
  return `${cut.slice(0, cut.lastIndexOf(' ') > max * 0.6 ? cut.lastIndexOf(' ') : cut.length).replace(/[\s,.;:—-]+$/, '')}…`;
};

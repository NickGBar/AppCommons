// Текст просьбы «нужно такое приложение». Общий для робота (scripts/requests.mjs) и MCP-серверов (scripts/mcp-core.mjs),
// поэтому без модулей node:. Текст пишет кто угодно, а читают его агенты: одна короткая строка без ссылок и разметки.
const clean = text => String(text || '').replace(/<!--|-->/g, '').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]+/g, ' ').replace(/[<>`]/g, '').replace(/@(?=\w)/g, '').replace(/\s+/g, ' ').trim();
const LINK = /https?:|www\.|\w\.(com|net|org|io|dev|app|ru|cn|me|xyz)\b/i;
export const NEED_LENGTH = [5, 90];

// Слова для поиска на GitHub: только обычные слова, без операторов вида stars:>1 и исключений через минус
export const searchWords = text => {
  const words = clean(text).toLowerCase().split(/[\s,;]+/).filter(Boolean);
  return words.length && words.length <= 5 && words.every(w => /^[a-z0-9][a-z0-9+#.-]{0,29}$/.test(w)) ? words.join(' ') : '';
};

export function cleanRequest(text) {
  const need = clean(text);
  if (LINK.test(need)) return { problem: 'requestLink', need: '' };
  return { need, ...((need.length < NEED_LENGTH[0] || need.length > NEED_LENGTH[1]) && { problem: 'requestNeed' }) };
}

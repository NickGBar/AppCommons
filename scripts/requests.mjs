// Просьбы «нужно такое приложение». Просьба — открытая задача GitHub с полями формы request-app, 👍 под ней значит «мне тоже нужно».
// Здесь только разбор полей; проверку аккаунта, повторы и сроки ведёт робот (scripts/robot.mjs), по словам для поиска
// ищет разведчик (scripts/scout.mjs).
import { OS_ID, osCode } from './feedback.mjs';
import { cleanRequest, searchWords } from './request-text.mjs';

export function readRequest(form, { osNames }) {
  const { need, problem } = cleanRequest(form.need);
  if (problem) return { problem };
  const replaces = cleanRequest(form.replaces).need;
  const os = osCode(form.system, osNames);
  return { need, replaces: replaces.length <= 40 ? replaces : '', os: os ? OS_ID[os] : '', keywords: searchWords(form.keywords) };
}

// Повтор — та же просьба с точностью до регистра и знаков
export const requestKey = need => need.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

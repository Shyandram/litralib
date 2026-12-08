// Answer languages for AI output (summaries, answers, reading guides). Shared by the browser and the server.
export const READING_LANGUAGES = [
  { code: 'en', label: 'English' },
  { code: 'zh-Hant', label: '繁體中文' },
  { code: 'zh-Hans', label: '简体中文' },
  { code: 'ja', label: '日本語' },
  { code: 'ko', label: '한국어' },
  { code: 'es', label: 'Español' },
  { code: 'fr', label: 'Français' },
  { code: 'de', label: 'Deutsch' },
];

export const DEFAULT_READING_LANGUAGE = 'en';

export function languageLabel(code) {
  return READING_LANGUAGES.find((language) => language.code === code)?.label ?? null;
}

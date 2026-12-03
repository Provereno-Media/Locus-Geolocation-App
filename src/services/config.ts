import type { GroundingTool } from './geo/types';

export interface ModelOption {
  id: string;
  label: string;
  preview?: boolean;
}

const SEARCH_ONLY_MODEL = 'gemini-2.5-flash-lite';

/** Models offered in Settings. The Gemini 3 models require billing for grounding. */
export const MODEL_OPTIONS: readonly ModelOption[] = [
  { id: SEARCH_ONLY_MODEL, label: 'Gemini 2.5 Flash-Lite (Web Search, eligible projects)' },
  { id: 'gemini-3.6-flash', label: 'Gemini 3.6 Flash (recommended with billing)' },
  { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash' },
  { id: 'gemini-3.5-flash', label: 'Gemini 3.5 Flash' },
  { id: 'gemini-3.1-pro-preview', label: 'Gemini 3.1 Pro (preview, slower, may be withdrawn)', preview: true },
];

export const DEFAULT_MODEL = 'gemini-3.6-flash';

export interface LocusConfig {
  apiKey: string;
  /** Empty when the saved model was retired and the user needs to choose again. */
  modelName: string;
  /** true: key kept in localStorage across sessions; false: only in this tab's sessionStorage. */
  rememberKey: boolean;
}

export const DEFAULT_CONFIG: LocusConfig = { apiKey: '', modelName: DEFAULT_MODEL, rememberKey: true };

const CONFIG_KEY = 'locus_config';
const SESSION_KEY = 'locus_session_key';
export const HISTORY_KEY = 'osint_history';

// Whitespace plus invisible characters that come along when a key is copied from
// chats or documents (zero-width spaces and joiners, word joiner, BOM, soft hyphen).
const INVISIBLE = /[\s\u200B-\u200D\u2060\uFEFF\u00AD]/g;

/** Removes whitespace and invisible characters picked up when copying a key. */
export function normalizeApiKey(raw: string): string {
  return raw.replace(INVISIBLE, '');
}

/**
 * Only checks what the browser needs to send the key as a header: visible ASCII.
 * Key formats differ (e.g. `AIza…`, `AQ.…`), so the exact alphabet is not enforced.
 */
export function hasValidKeyChars(key: string): boolean {
  return /^[\x21-\x7E]+$/.test(key);
}

export function isKnownModel(id: string): boolean {
  return MODEL_OPTIONS.some((m) => m.id === id);
}

export function isRetiredModel(id: string): boolean {
  // Google now redirects these requests under the replacement model's pricing.
  return id.replace(/^models\//, '') === 'gemini-2.5-flash';
}

export function isSearchOnlyModel(id: string): boolean {
  return id.replace(/^models\//, '') === SEARCH_ONLY_MODEL;
}

export function defaultGroundingForModel(id: string): GroundingTool {
  return isSearchOnlyModel(id) ? 'search' : 'maps';
}

function readSessionKey(): string {
  try {
    return sessionStorage.getItem(SESSION_KEY) ?? '';
  } catch {
    return '';
  }
}

export function getConfig(): LocusConfig {
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<LocusConfig>;
      const rememberKey = parsed.rememberKey !== false;
      const savedModel = typeof parsed.modelName === 'string' ? parsed.modelName : DEFAULT_MODEL;
      let modelName = DEFAULT_MODEL;
      if (savedModel === '' || isRetiredModel(savedModel)) {
        modelName = '';
      } else if (isKnownModel(savedModel)) {
        modelName = savedModel;
      }
      return {
        apiKey: normalizeApiKey(rememberKey ? (typeof parsed.apiKey === 'string' ? parsed.apiKey : '') : readSessionKey()),
        modelName,
        rememberKey,
      };
    }
  } catch (e) {
    console.error('Could not read settings from localStorage', e);
  }
  return { ...DEFAULT_CONFIG, apiKey: normalizeApiKey(readSessionKey()) };
}

export function saveConfig(config: LocusConfig): boolean {
  try {
    if (config.rememberKey) {
      localStorage.setItem(CONFIG_KEY, JSON.stringify(config));
      sessionStorage.removeItem(SESSION_KEY);
    } else {
      const { apiKey, ...rest } = config;
      localStorage.setItem(CONFIG_KEY, JSON.stringify(rest));
      sessionStorage.setItem(SESSION_KEY, apiKey);
    }
    return true;
  } catch (e) {
    console.error('Could not save settings to browser storage', e);
    return false;
  }
}

export function clearLocalData(): void {
  try {
    localStorage.removeItem(CONFIG_KEY);
    localStorage.removeItem(HISTORY_KEY);
    sessionStorage.removeItem(SESSION_KEY);
  } catch (e) {
    console.error('Could not clear browser storage', e);
  }
}

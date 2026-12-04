import type { GroundingTool } from './geo/types';

export interface ModelOption {
  id: string;
  label: string;
  groundingTools: readonly GroundingTool[];
}

export const DEFAULT_GROUNDING: GroundingTool = 'none';
export const GROUNDING_LABELS = { none: 'No external search', search: 'Web Search', maps: 'Google Maps' } as const;
const ALL_GROUNDING_TOOLS = ['none', 'search', 'maps'] as const;

/** Models offered in Settings. The Gemini 3 models require billing for grounding. */
export const MODEL_OPTIONS: readonly ModelOption[] = [
  { id: 'gemini-3.6-flash', label: 'Gemini 3.6 Flash', groundingTools: ALL_GROUNDING_TOOLS },
  { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', groundingTools: ALL_GROUNDING_TOOLS },
  { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', groundingTools: ALL_GROUNDING_TOOLS },
  { id: 'gemini-3.1-pro-preview', label: 'Gemini 3.1 Pro (preview)', groundingTools: ALL_GROUNDING_TOOLS },
  { id: 'gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash-Lite (eligible projects)', groundingTools: ['none', 'search'] },
];

export const DEFAULT_MODEL = 'gemini-3.6-flash';

export interface LocusConfig {
  apiKey: string;
  /** Empty when the saved model was retired and the user needs to choose again. */
  modelName: string;
  /** true: key kept in localStorage across sessions; false: only in this tab's sessionStorage. */
  rememberKey: boolean;
  groundingTool: GroundingTool;
}

export const DEFAULT_CONFIG: LocusConfig = { apiKey: '', modelName: DEFAULT_MODEL, rememberKey: true, groundingTool: DEFAULT_GROUNDING };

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
  const name = id.replace(/^models\//, '');
  return name === 'gemini-2.5-flash' || name === 'gemini-3.5-flash';
}

export function groundingToolsForModel(id: string): readonly GroundingTool[] {
  return MODEL_OPTIONS.find((model) => model.id === id.replace(/^models\//, ''))?.groundingTools ?? [DEFAULT_GROUNDING];
}

export function isGroundingTool(value: unknown): value is GroundingTool {
  return value === 'none' || value === 'search' || value === 'maps';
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
      const savedModel = typeof parsed.modelName === 'string' ? parsed.modelName.replace(/^models\//, '') : DEFAULT_MODEL;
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
        groundingTool: isGroundingTool(parsed.groundingTool) && groundingToolsForModel(modelName).includes(parsed.groundingTool)
          ? parsed.groundingTool
          : DEFAULT_GROUNDING,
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

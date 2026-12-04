import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearLocalData, DEFAULT_MODEL, groundingToolsForModel, getConfig, hasValidKeyChars, MODEL_OPTIONS, normalizeApiKey, saveConfig } from './config';

class MemoryStorage {
  private data = new Map<string, string>();
  getItem(k: string) {
    return this.data.has(k) ? this.data.get(k)! : null;
  }
  setItem(k: string, v: string) {
    this.data.set(k, String(v));
  }
  removeItem(k: string) {
    this.data.delete(k);
  }
  clear() {
    this.data.clear();
  }
}

let local: MemoryStorage;
let session: MemoryStorage;

beforeEach(() => {
  local = new MemoryStorage();
  session = new MemoryStorage();
  vi.stubGlobal('localStorage', local);
  vi.stubGlobal('sessionStorage', session);
});

describe('config storage', () => {
  it('defaults to remembering the key', () => {
    expect(getConfig()).toEqual({ apiKey: '', modelName: DEFAULT_MODEL, rememberKey: true, groundingTool: 'none' });
  });

  it('replaces a saved model that is no longer offered with the default', () => {
    local.setItem('locus_config', JSON.stringify({ apiKey: 'k', modelName: 'withdrawn-model', rememberKey: true, groundingTool: 'none' }));
    expect(getConfig().modelName).toBe(DEFAULT_MODEL);
    expect(DEFAULT_MODEL).toBe('gemini-3.6-flash');
  });

  it.each(['gemini-2.5-flash', 'models/gemini-2.5-flash', 'gemini-3.5-flash'])('requires a new choice for retired model %s', (modelName) => {
    const saved = JSON.stringify({ apiKey: 'key', modelName, rememberKey: true, groundingTool: 'none' });
    local.setItem('locus_config', saved);

    expect(getConfig()).toEqual({ apiKey: 'key', modelName: '', rememberKey: true, groundingTool: 'none' });
    expect(getConfig().modelName).toBe('');
    expect(local.getItem('locus_config')).toBe(saved);
    expect(MODEL_OPTIONS.some(({ id }) => id === modelName)).toBe(false);
  });

  it('preserves a tab-only key while waiting and saves the explicit replacement', () => {
    local.setItem('locus_config', JSON.stringify({ modelName: 'gemini-2.5-flash', rememberKey: false, groundingTool: 'none' }));
    session.setItem('locus_session_key', 'tab-key');
    const pending = getConfig();
    expect(pending).toEqual({ apiKey: 'tab-key', modelName: '', rememberKey: false, groundingTool: 'none' });

    const replacement = { ...pending, modelName: 'gemini-3.8-flash' };
    expect(saveConfig(replacement)).toBe(true);
    expect(getConfig()).toEqual(replacement);
    expect(local.getItem('locus_config')).not.toContain('tab-key');
  });

  it('persists the explicitly selected compatible search mode', () => {
    const saved = { apiKey: 'key', modelName: 'gemini-2.5-flash-lite', rememberKey: true, groundingTool: 'search' } as const;
    expect(saveConfig(saved)).toBe(true);
    const config = getConfig();
    expect(config).toEqual(saved);
    expect(groundingToolsForModel(config.modelName)).toEqual(['none', 'search']);
    expect(groundingToolsForModel(DEFAULT_MODEL)).toContain('maps');
  });

  it('reads configs saved before the rememberKey option as remembered', () => {
    local.setItem('locus_config', JSON.stringify({ apiKey: 'old-key', modelName: DEFAULT_MODEL }));
    expect(getConfig()).toMatchObject({ apiKey: 'old-key', rememberKey: true, groundingTool: 'none' });
  });

  it('keeps a remembered key in localStorage only', () => {
    expect(saveConfig({ apiKey: 'k1', modelName: DEFAULT_MODEL, rememberKey: true, groundingTool: 'none' })).toBe(true);
    expect(JSON.parse(local.getItem('locus_config')!).apiKey).toBe('k1');
    expect(session.getItem('locus_session_key')).toBeNull();
    expect(getConfig().apiKey).toBe('k1');
  });

  it('keeps a non-remembered key out of localStorage', () => {
    saveConfig({ apiKey: 'k1', modelName: DEFAULT_MODEL, rememberKey: true, groundingTool: 'none' });
    saveConfig({ apiKey: 'k2', modelName: DEFAULT_MODEL, rememberKey: false, groundingTool: 'none' });
    expect(local.getItem('locus_config')).not.toContain('k1');
    expect(local.getItem('locus_config')).not.toContain('k2');
    expect(session.getItem('locus_session_key')).toBe('k2');
    expect(getConfig()).toMatchObject({ apiKey: 'k2', rememberKey: false, groundingTool: 'none' });
  });

  it('loses a non-remembered key when the session ends', () => {
    saveConfig({ apiKey: 'k2', modelName: DEFAULT_MODEL, rememberKey: false, groundingTool: 'none' });
    session.clear();
    expect(getConfig()).toMatchObject({ apiKey: '', rememberKey: false, groundingTool: 'none' });
  });

  it('clears the key from both storages', () => {
    saveConfig({ apiKey: 'k2', modelName: DEFAULT_MODEL, rememberKey: false, groundingTool: 'none' });
    clearLocalData();
    expect(local.getItem('locus_config')).toBeNull();
    expect(session.getItem('locus_session_key')).toBeNull();
  });
});

describe('API key cleanup', () => {
  it('removes whitespace and invisible characters picked up when copying', () => {
    expect(normalizeApiKey(' AIza\u200bSy-key_1\uFEFF\n')).toBe('AIzaSy-key_1');
    expect(normalizeApiKey('AIza\u00a0Sy\u2060X\u00adY')).toBe('AIzaSyXY');
  });

  it('accepts any visible ASCII key and rejects other characters', () => {
    expect(hasValidKeyChars('AIzaSyA-b_C9')).toBe(true);
    expect(hasValidKeyChars('AQ.Ab8RN6Kx-y_z.9')).toBe(true);
    expect(hasValidKeyChars('AIzaКИР')).toBe(false);
    expect(hasValidKeyChars('AIza\u00e9key')).toBe(false);
  });

  it('cleans a key already stored with invisible characters', () => {
    local.setItem('locus_config', JSON.stringify({ apiKey: 'AIza\u200bSyOld', modelName: DEFAULT_MODEL }));
    expect(getConfig().apiKey).toBe('AIzaSyOld');
  });
});

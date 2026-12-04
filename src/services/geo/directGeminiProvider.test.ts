import { beforeEach, describe, expect, it, vi } from 'vitest';

const generateContent = vi.fn();
// Analysis requests are streamed; by default a stream yields the mocked answer as one chunk.
const generateContentStream = vi.fn(async (params: any) => {
  const response = await generateContent(params);
  return (async function* () {
    yield response;
  })();
});
const chatsCreate = vi.fn();
const modelGet = vi.fn();
const ctorArgs: unknown[] = [];

vi.mock('@google/genai', () => ({
  GoogleGenAI: class {
    models = { get: modelGet, generateContentStream };
    chats = { create: chatsCreate };
    constructor(opts: unknown) {
      ctorArgs.push(opts);
    }
  },
}));

const { DirectGeminiProvider, collectAnswer } = await import('./directGeminiProvider');
const { LocusError } = await import('./errors');

const answer = (text: string, metadata?: unknown) => ({
  text,
  candidates: [{ finishReason: 'STOP', groundingMetadata: metadata }],
});
const good = JSON.stringify({
  locationName: 'Tallinn',
  coordinates: { lat: 59.437, lng: 24.7536 },
  confidence: 0.7,
  searchQueriesExecuted: ['claimed query'],
});
const input = { base64Data: 'AAAA', mimeType: 'image/jpeg', mode: 'visual' as const, groundingTool: 'maps' as const };
const provider = (modelName = 'gemini-3.8-flash') =>
  new DirectGeminiProvider(() => ({ apiKey: 'test-key', modelName }));

beforeEach(() => {
  generateContent.mockReset();
  generateContentStream.mockClear();
  chatsCreate.mockReset();
  modelGet.mockReset();
  ctorArgs.length = 0;
});

describe('DirectGeminiProvider', () => {
  it('requires a key', async () => {
    const p = new DirectGeminiProvider(() => ({ apiKey: '', modelName: 'gemini-3.8-flash' }));
    await expect(p.analyzeImage(input)).rejects.toMatchObject({ code: 'NO_KEY' });
  });

  it('rejects a key with invalid characters before sending anything', async () => {
    const p = new DirectGeminiProvider(() => ({ apiKey: 'AIzaКИР', modelName: 'gemini-2.5-flash' }));
    await expect(p.analyzeImage(input)).rejects.toMatchObject({ code: 'BAD_KEY' });
    expect(generateContent).not.toHaveBeenCalled();
  });

  it('creates the client with the key only (no custom headers)', async () => {
    generateContent.mockResolvedValue(answer(good));
    await provider().analyzeImage(input);
    expect(ctorArgs).toEqual([{ apiKey: 'test-key' }]);
  });

  it('analyzes an image without sending any external search tool', async () => {
    generateContent.mockResolvedValue(answer(good));
    const result = await provider().analyzeImage({ ...input, groundingTool: 'none' });
    const request = generateContent.mock.calls[0][0];
    expect(request.config.tools).toBeUndefined();
    expect(request.contents[0].parts[1].text).toContain('External search is disabled');
    expect(result).toMatchObject({ groundingTool: 'none', sources: [], groundingQueries: [] });
  });

  it('does not request JSON mode together with Maps grounding', async () => {
    generateContent.mockResolvedValue(answer(good));
    await provider().analyzeImage(input);
    const config = generateContent.mock.calls[0][0].config;
    expect(config.tools).toEqual([{ googleMaps: {} }]);
    expect(config.responseMimeType).toBeUndefined();
  });

  it('separates real grounding queries from model-reported ones', async () => {
    generateContent.mockResolvedValue(
      answer(good, {
        webSearchQueries: ['real query'],
        groundingChunks: [{ maps: { uri: 'https://maps.google.com/?cid=1', title: 'Raekoja plats' } }],
      }),
    );
    const r = await provider().analyzeImage(input);
    expect(r.groundingQueries).toEqual(['real query']);
    expect(r.modelReportedQueries).toEqual(['claimed query']);
    expect(r.sources).toEqual([{ uri: 'https://maps.google.com/?cid=1', title: 'Raekoja plats', type: 'maps' }]);
    expect(r.model).toBe('gemini-3.8-flash');
  });

  it('returns a parse error without automatically running another analysis', async () => {
    generateContent.mockResolvedValue(answer('not json'));
    await expect(provider().analyzeImage(input)).rejects.toMatchObject({ code: 'PARSE' });
    expect(generateContent).toHaveBeenCalledTimes(1);
  });

  it('reports an empty answer as BLOCKED without retrying', async () => {
    generateContent.mockResolvedValue({ text: '', candidates: [{ finishReason: 'SAFETY' }] });
    await expect(provider().analyzeImage(input)).rejects.toBeInstanceOf(LocusError);
    expect(generateContent).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['model not found', 'MODEL_UNAVAILABLE'],
    ['This model is no longer available to new users.', 'MODEL_RETIRED'],
  ])('keeps the selected model on failure: %s', async (message, code) => {
    generateContent.mockRejectedValueOnce(Object.assign(new Error(message), { status: 404 }));
    await expect(provider('gemini-3.1-pro-preview').analyzeImage({ ...input, groundingTool: 'search' }))
      .rejects.toMatchObject({ code });
    expect(generateContent).toHaveBeenCalledTimes(1);
    expect(generateContent.mock.calls[0][0].model).toBe('gemini-3.1-pro-preview');
  });

  it.each(['', 'gemini-2.5-flash', 'models/gemini-2.5-flash'])('blocks analysis and chat before contacting Google for %j', async (modelName) => {
    generateContent.mockResolvedValue(answer(good));
    const result = { ...(await provider().analyzeImage(input)), model: 'gemini-2.5-flash' };
    generateContentStream.mockClear();
    generateContent.mockClear();
    ctorArgs.length = 0;
    const pending = provider(modelName);
    await expect(pending.analyzeImage(input)).rejects.toMatchObject({ code: 'MODEL_SELECTION_REQUIRED' });
    expect(() => pending.createChatSession(input, result)).toThrow('Choose a Gemini model in Settings');
    expect(ctorArgs).toEqual([]);
    expect(generateContentStream).not.toHaveBeenCalled();
    expect(generateContent).not.toHaveBeenCalled();
    expect(chatsCreate).not.toHaveBeenCalled();
  });

  it('sends Search with Flash-Lite and attributes the grounding sources', async () => {
    generateContent.mockResolvedValue(answer(good, {
      webSearchQueries: ['Tallinn town hall'],
      groundingChunks: [{ web: { uri: 'https://example.com/tallinn', title: 'Town hall' } }],
    }));
    const p = provider('gemini-2.5-flash-lite');
    const result = await p.analyzeImage({ ...input, groundingTool: 'search' });
    expect(generateContent.mock.calls[0][0].config.tools).toEqual([{ googleSearch: {} }]);
    expect(result).toMatchObject({
      model: 'gemini-2.5-flash-lite', groundingTool: 'search', groundingQueries: ['Tallinn town hall'],
      sources: [{ uri: 'https://example.com/tallinn', type: 'web' }],
    });
    expect(result.modelFallbackFrom).toBeUndefined();
  });

  it('rejects Maps with Flash-Lite before making an API request', async () => {
    await expect(provider('gemini-2.5-flash-lite').analyzeImage(input))
      .rejects.toMatchObject({ code: 'MODEL_TOOL_UNAVAILABLE' });
    expect(generateContentStream).not.toHaveBeenCalled();
  });

  it.each([
    ['Quota exceeded for Google Maps grounding', 'GROUNDING_QUOTA'],
    ['You exceeded your current quota', 'QUOTA'],
  ])('reports 429 without a follow-up request: %s', async (message, code) => {
    generateContent.mockRejectedValue(Object.assign(new Error(message), { status: 429 }));
    await expect(provider().analyzeImage(input)).rejects.toMatchObject({ code });
    expect(generateContent).toHaveBeenCalledTimes(1);
  });

  it('checks model metadata using the draft key and makes no generation request', async () => {
    modelGet.mockResolvedValue({ supportedActions: ['generateContent'] });
    await expect(provider().checkModelAccess('draft-key', 'gemini-3.6-flash')).resolves.toBeUndefined();
    expect(modelGet).toHaveBeenCalledWith(expect.objectContaining({ model: 'gemini-3.6-flash' }));
    expect(ctorArgs).toEqual([{ apiKey: 'draft-key' }]);
    expect(generateContentStream).not.toHaveBeenCalled();
  });

  it('surfaces an unavailable model in the key check', async () => {
    modelGet.mockRejectedValue(Object.assign(new Error('model not found'), { status: 404 }));
    await expect(provider().checkModelAccess('draft-key', 'gemini-3.6-flash')).rejects.toMatchObject({ code: 'MODEL_UNAVAILABLE' });
    expect(generateContentStream).not.toHaveBeenCalled();
  });

  it('does not probe on other errors', async () => {
    generateContent.mockRejectedValue(Object.assign(new Error('API key not valid'), { status: 400 }));
    await expect(provider().analyzeImage(input)).rejects.toMatchObject({ code: 'AUTH' });
    expect(generateContent).toHaveBeenCalledTimes(1);
  });

  it('reports a retired default model clearly', async () => {
    generateContent.mockRejectedValue(
      Object.assign(new Error('This model models/gemini-3.6-flash is no longer available to new users.'), { status: 404 }),
    );
    await expect(provider('gemini-3.6-flash').analyzeImage(input)).rejects.toMatchObject({ code: 'MODEL_RETIRED' });
  });

  it('streams the analysis and asks for thought summaries to keep the connection busy', async () => {
    generateContent.mockResolvedValue(answer(good));
    await provider().analyzeImage(input);
    expect(generateContentStream).toHaveBeenCalledTimes(1);
    expect(generateContentStream.mock.calls[0][0].config.thinkingConfig).toEqual({ includeThoughts: true });
  });

  it('joins streamed chunks, skipping thought summaries', () => {
    const r = collectAnswer([
      { candidates: [{ content: { parts: [{ text: 'thinking about signs', thought: true }] } }] },
      { candidates: [{ content: { parts: [{ text: '{"locationName":' }] } }] },
      {
        candidates: [
          {
            content: { parts: [{ text: '"Tallinn"}' }] },
            finishReason: 'STOP',
            groundingMetadata: { webSearchQueries: ['q'] },
          },
        ],
      },
    ] as never);
    expect(r.text).toBe('{"locationName":"Tallinn"}');
    expect(r.finishReason).toBe('STOP');
    expect(r.groundingMetadata).toEqual([{ webSearchQueries: ['q'] }]);
  });

  it('keeps sources and suggestions from earlier streamed chunks', async () => {
    generateContentStream.mockImplementationOnce(async () => (async function* () {
      yield answer(good, {
        webSearchQueries: ['town hall', 'Tallinn'],
        groundingChunks: [{ web: { uri: 'https://example.org/place', title: 'Town Hall' } }],
        searchEntryPoint: { renderedContent: '<a href="https://example.org/">Town Hall</a>' },
      });
      yield answer('', {
        webSearchQueries: ['Tallinn', 'Raekoja plats'],
        groundingChunks: [{ web: { uri: 'https://example.org/place', title: 'Town Hall' } }],
      });
      yield answer('', {});
    })());

    const result = await provider().analyzeImage({ ...input, groundingTool: 'search' });
    expect(result.groundingQueries).toEqual(['town hall', 'Tallinn', 'Raekoja plats']);
    expect(result.sources).toEqual([{ uri: 'https://example.org/place', title: 'Town Hall', type: 'web' }]);
    expect(result.searchEntryPointHtml).toContain('Town Hall');
  });

  it('reports how long a dropped connection lasted', async () => {
    generateContentStream.mockImplementationOnce(async () =>
      (async function* () {
        yield { candidates: [{ content: { parts: [{ text: '...', thought: true }] } }] };
        throw new TypeError('Failed to fetch');
      })(),
    );
    const error = await provider().analyzeImage(input).catch((e) => e);
    expect(error).toMatchObject({ code: 'NETWORK' });
    expect(error.detail).toMatch(/^connection closed after \d+ s; the request may still have been processed and billed$/);
  });

  it.each(['gemini-2.5-flash', 'gemini-3.8-flash', 'unknown'])('uses the configured chat model when history names %s', async (model) => {
    generateContent.mockResolvedValue(answer(good));
    const result = { ...(await provider().analyzeImage(input)), model };
    provider('gemini-3.6-flash').createChatSession({ base64Data: 'AAAA', mimeType: 'image/jpeg' }, result);
    expect(chatsCreate.mock.calls[0][0].model).toBe('gemini-3.6-flash');
  });
});

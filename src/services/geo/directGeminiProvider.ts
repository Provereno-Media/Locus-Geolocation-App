import { GoogleGenAI, type GenerateContentResponse, type GroundingMetadata } from '@google/genai';
import { getConfig, groundingToolsForModel, hasValidKeyChars, isRetiredModel, normalizeApiKey, type LocusConfig } from '../config';
import { LocusError, mapGeminiError } from './errors';
import { extractGrounding } from './grounding';
import { buildChatSystemInstruction, buildGeolocationPrompt } from './prompt';
import { parseModelGeolocation } from './schema';
import type {
  AnalyzeImageInput,
  ChatSession,
  GeolocationResult,
  GeoProvider,
  ImageInput,
} from './types';

type ProviderConfig = Pick<LocusConfig, 'apiKey' | 'modelName'>;

/** What runAnalysis needs from a (possibly streamed) model answer. */
interface CollectedAnswer {
  text: string;
  finishReason?: string;
  groundingMetadata: GroundingMetadata[];
}

/**
 * Joins streamed chunks into one answer. Thought summaries are skipped: they are only
 * requested so that bytes keep flowing while the model thinks and searches.
 */
export function collectAnswer(chunks: GenerateContentResponse[]): CollectedAnswer {
  let text = '';
  let finishReason: string | undefined;
  const groundingMetadata: GroundingMetadata[] = [];
  for (const chunk of chunks) {
    const candidate = chunk.candidates?.[0];
    const parts = candidate?.content?.parts;
    if (parts) {
      for (const part of parts) if (!part.thought && part.text) text += part.text;
    } else if (chunk.text) {
      text += chunk.text;
    }
    if (candidate?.finishReason) finishReason = candidate.finishReason;
    if (candidate?.groundingMetadata) groundingMetadata.push(candidate.groundingMetadata);
  }
  return { text, finishReason, groundingMetadata };
}

/**
 * BYOK (ADR-001): the browser calls Gemini directly with the user's own key.
 * Images never pass through Provereno infrastructure.
 */
export class DirectGeminiProvider implements GeoProvider {
  readonly id = 'direct-gemini';

  private client: GoogleGenAI | null = null;
  private clientKey: string | null = null;

  constructor(private readonly readConfig: () => ProviderConfig = getConfig) {}

  async checkModelAccess(rawKey: string, modelName: string): Promise<void> {
    const { apiKey } = this.validateConfig({ apiKey: normalizeApiKey(rawKey), modelName });
    try {
      const model = await new GoogleGenAI({ apiKey }).models.get({ model: modelName, config: { httpOptions: { timeout: 10_000 } } });
      if (model.supportedActions && !model.supportedActions.includes('generateContent')) {
        throw new LocusError('MODEL_UNAVAILABLE');
      }
    } catch (error) {
      throw mapGeminiError(error);
    }
  }

  async analyzeImage(input: AnalyzeImageInput): Promise<GeolocationResult> {
    const { apiKey, modelName } = this.requireConfig();
    if (!groundingToolsForModel(modelName).includes(input.groundingTool)) {
      throw new LocusError('MODEL_TOOL_UNAVAILABLE');
    }
    return this.runAnalysis(apiKey, modelName, input);
  }

  createChatSession(image: ImageInput, result: GeolocationResult): ChatSession {
    const { apiKey, modelName } = this.requireConfig();
    const chat = this.getClient(apiKey).chats.create({
      model: modelName,
      config: {
        systemInstruction: buildChatSystemInstruction(result),
        temperature: 0.3,
      },
    });

    let imageSent = false;

    return {
      async sendMessage(text: string): Promise<string> {
        try {
          const response = imageSent
            ? await chat.sendMessage({ message: text })
            : await chat.sendMessage({
                message: [{ inlineData: { data: image.base64Data, mimeType: image.mimeType } }, { text }],
              });
          imageSent = true;
          return response.text ?? '';
        } catch (error) {
          throw mapGeminiError(error);
        }
      },
    };
  }

  private requireConfig(): ProviderConfig {
    return this.validateConfig(this.readConfig());
  }

  private validateConfig(config: ProviderConfig): ProviderConfig {
    if (!config.apiKey) throw new LocusError('NO_KEY');
    if (!hasValidKeyChars(config.apiKey)) throw new LocusError('BAD_KEY');
    if (!config.modelName || isRetiredModel(config.modelName)) throw new LocusError('MODEL_SELECTION_REQUIRED');
    return config;
  }

  private getClient(apiKey: string): GoogleGenAI {
    if (!this.client || this.clientKey !== apiKey) {
      this.client = new GoogleGenAI({ apiKey });
      this.clientKey = apiKey;
    }
    return this.client;
  }

  private async runAnalysis(
    apiKey: string,
    model: string,
    input: AnalyzeImageInput,
  ): Promise<GeolocationResult> {
    const { text, finishReason, groundingMetadata } = await this.generate(apiKey, model, input);
    if (!text.trim()) {
      throw new LocusError('BLOCKED', `finishReason=${finishReason ?? 'none'}`);
    }

    const parsed = parseModelGeolocation(text);
    if (!parsed.ok) throw new LocusError('PARSE', parsed.error);

    const grounding = extractGrounding(input.groundingTool === 'none' ? [] : groundingMetadata);
    const { searchQueriesExecuted, ...data } = parsed.data;
    return {
      ...data,
      modelReportedQueries: input.groundingTool === 'none' ? [] : searchQueriesExecuted,
      groundingQueries: grounding.groundingQueries,
      sources: grounding.sources,
      searchEntryPointHtml: grounding.searchEntryPointHtml,
      model,
      mode: input.mode,
      groundingTool: input.groundingTool,
      analyzedAt: new Date().toISOString(),
    };
  }

  private async generate(
    apiKey: string,
    model: string,
    input: AnalyzeImageInput,
  ): Promise<CollectedAnswer> {
    // Streamed so that data keeps flowing during long grounded requests: proxies that
    // close idle connections otherwise drop the answer after Google has processed (and
    // billed) the request.
    const startedAt = Date.now();
    try {
      const stream = await this.getClient(apiKey).models.generateContentStream({
        model,
        contents: [
          {
            role: 'user',
            parts: [
              { inlineData: { data: input.base64Data, mimeType: input.mimeType } },
              { text: buildGeolocationPrompt(input.mode, input.groundingTool) },
            ],
          },
        ],
        config: {
          // A3: JSON mode (responseMimeType) together with Google Maps grounding is not
          // documented as supported. We rely on the prompt plus tolerant parsing and
          // schema validation instead. Re-evaluate after a live test with a real key.
          ...(input.groundingTool !== 'none' && {
            tools: [input.groundingTool === 'maps' ? { googleMaps: {} } : { googleSearch: {} }],
          }),
          thinkingConfig: { includeThoughts: true },
        },
      });
      const chunks: GenerateContentResponse[] = [];
      for await (const chunk of stream) chunks.push(chunk);
      return collectAnswer(chunks);
    } catch (error) {
      const seconds = Math.round((Date.now() - startedAt) / 1000);
      const mapped = mapGeminiError(error, input.groundingTool !== 'none');
      if (mapped.code === 'NETWORK') {
        throw new LocusError('NETWORK', `connection closed after ${seconds} s; the request may still have been processed and billed`);
      }
      throw mapped;
    }
  }
}

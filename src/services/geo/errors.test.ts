import { describe, expect, it } from 'vitest';
import { LocusError, mapGeminiError } from './errors';

const apiError = (status: number, message: string) => Object.assign(new Error(message), { status });

describe('mapGeminiError', () => {
  it.each([
    [apiError(400, 'API key not valid. Please pass a valid API key.'), 'AUTH'],
    [apiError(429, 'RESOURCE_EXHAUSTED'), 'QUOTA'],
    [apiError(404, 'models/gemini-x is not found for API version v1beta'), 'MODEL_UNAVAILABLE'],
    [apiError(404, 'This model models/gemini-2.5-flash is no longer available to new users.'), 'MODEL_RETIRED'],
    [apiError(400, 'User location is not supported for the API use.'), 'REGION'],
    [apiError(403, 'PERMISSION_DENIED'), 'PERMISSION'],
    [apiError(403, 'API_KEY_HTTP_REFERRER_BLOCKED'), 'KEY_RESTRICTED'],
    [apiError(503, 'Service unavailable'), 'SERVICE_UNAVAILABLE'],
    [new TypeError('Failed to fetch'), 'NETWORK'],
    [new TypeError("Failed to execute 'fetch' on 'Window': String contains non ISO-8859-1 code point."), 'BAD_KEY'],
    [new Error('something odd'), 'UNKNOWN'],
  ])('maps %s to %s', (error, code) => {
    expect(mapGeminiError(error).code).toBe(code);
  });

  it('identifies an explicit grounding permission error only for a grounded request', () => {
    const error = apiError(403, 'Google Maps grounding requires billing');
    expect(mapGeminiError(error, true).code).toBe('GROUNDING_UNAVAILABLE');
    expect(mapGeminiError(error).code).toBe('PERMISSION');
  });

  it('passes LocusError through', () => {
    const e = new LocusError('PARSE');
    expect(mapGeminiError(e)).toBe(e);
  });

  it('keeps the raw message as detail', () => {
    expect(mapGeminiError(apiError(429, 'quota')).detail).toBe('quota');
  });
});

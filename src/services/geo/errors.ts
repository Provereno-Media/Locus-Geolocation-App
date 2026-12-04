export type LocusErrorCode =
  | 'NO_KEY'
  | 'BAD_KEY'
  | 'AUTH'
  | 'KEY_RESTRICTED'
  | 'PERMISSION'
  | 'GROUNDING_UNAVAILABLE'
  | 'SERVICE_UNAVAILABLE'
  | 'QUOTA'
  | 'GROUNDING_QUOTA'
  | 'REGION'
  | 'MODEL_SELECTION_REQUIRED'
  | 'MODEL_TOOL_UNAVAILABLE'
  | 'MODEL_UNAVAILABLE'
  | 'MODEL_RETIRED'
  | 'BLOCKED'
  | 'PARSE'
  | 'NETWORK'
  | 'UNKNOWN';

const MESSAGES: Record<LocusErrorCode, string> = {
  NO_KEY: 'Gemini API key is not set. Open Settings to add your key.',
  BAD_KEY: 'The API key contains invalid characters. Open Settings, clear the key field and paste the key again.',
  AUTH: 'Gemini rejected the API key. Check the key in Settings.',
  KEY_RESTRICTED: 'Google blocked this key for this site or API. Check the key restrictions in Google Cloud.',
  PERMISSION: 'Google denied access. Check the permissions and Gemini API settings for your project.',
  GROUNDING_UNAVAILABLE: 'Google did not allow external search for this model or project. Check billing and tool access.',
  SERVICE_UNAVAILABLE: 'Google Gemini is temporarily unavailable. Try again later.',
  QUOTA: 'Google limited this request. Check the project’s rate, quota and billing in Google AI Studio.',
  GROUNDING_QUOTA:
    'Google reported a Search or Maps quota limit. Check grounding limits in Google AI Studio.',
  REGION: 'Gemini API is not available in your region.',
  MODEL_SELECTION_REQUIRED: 'Choose a Gemini model in Settings before making a request.',
  MODEL_TOOL_UNAVAILABLE: 'The selected model does not support this search mode in LOCUS. Choose an available mode or model.',
  MODEL_UNAVAILABLE: 'The selected model is not available for this key. Choose another model in Settings.',
  MODEL_RETIRED: 'Google no longer offers this model for this project. Choose another model in Settings.',
  BLOCKED: 'Gemini returned no answer for this image (blocked or empty response).',
  PARSE: 'The model answered, but the result could not be read. Try again or switch the grounding mode.',
  NETWORK: 'The connection to Gemini API was lost. A proxy, VPN or firewall may be closing long requests.',
  UNKNOWN: 'Gemini API request failed.',
};

export class LocusError extends Error {
  readonly code: LocusErrorCode;
  readonly detail?: string;

  constructor(code: LocusErrorCode, detail?: string) {
    super(MESSAGES[code]);
    this.name = 'LocusError';
    this.code = code;
    this.detail = detail;
  }
}

function statusOf(error: unknown): number | undefined {
  if (error && typeof error === 'object' && 'status' in error) {
    const status = (error as { status: unknown }).status;
    if (typeof status === 'number') return status;
  }
  return undefined;
}

export function mapGeminiError(error: unknown, withGrounding = false): LocusError {
  if (error instanceof LocusError) return error;

  const message = error instanceof Error ? error.message : String(error);
  const text = message.toLowerCase();
  const status = statusOf(error);

  if (text.includes('api key not valid') || text.includes('api_key_invalid') || status === 401) {
    return new LocusError('AUTH', message);
  }
  if (text.includes('location is not supported') || text.includes('user location')) {
    return new LocusError('REGION', message);
  }
  if (/api_key_(?:http_referrer|service|ip_address|android_app|ios_app)_blocked|referer.*blocked/.test(text)) {
    return new LocusError('KEY_RESTRICTED', message);
  }
  const mentionsGrounding = /grounding|google[_ ]?(?:search|maps)/.test(text);
  if (status === 429 || text.includes('resource_exhausted')) {
    return new LocusError(withGrounding && mentionsGrounding ? 'GROUNDING_QUOTA' : 'QUOTA', message);
  }
  if (withGrounding && (mentionsGrounding || /(?:enable|requires?) billing|billing (?:is )?disabled/.test(text)) &&
      (status === 400 || status === 403 || text.includes('failed_precondition'))) {
    return new LocusError('GROUNDING_UNAVAILABLE', message);
  }
  if (text.includes('no longer available')) {
    return new LocusError('MODEL_RETIRED', message);
  }
  if (status === 404 || (text.includes('model') && text.includes('not found'))) {
    return new LocusError('MODEL_UNAVAILABLE', message);
  }
  if (status === 403 || text.includes('permission_denied')) {
    return new LocusError('PERMISSION', message);
  }
  if (status === 502 || status === 503 || status === 504) return new LocusError('SERVICE_UNAVAILABLE', message);
  if (error instanceof TypeError && text.includes('iso-8859-1')) {
    return new LocusError('BAD_KEY', message);
  }
  if (error instanceof TypeError && /fetch|network|load failed/.test(text)) {
    return new LocusError('NETWORK', message);
  }
  return new LocusError('UNKNOWN', message);
}

import type { GroundingMetadata } from '@google/genai';
import type { GeolocationResult, GroundingSource } from './types';

export const GROUNDING_STATUS_LABELS = {
  'image-only': 'Hypothesis based on the image',
  'no-sources': 'Search requested, no sources returned',
  'sources-returned': 'Google returned sources',
} as const;

export function groundingStatus(result: Pick<GeolocationResult, 'groundingTool' | 'sources'>): keyof typeof GROUNDING_STATUS_LABELS {
  if (result.groundingTool === 'none') return 'image-only';
  return result.sources.length ? 'sources-returned' : 'no-sources';
}

export interface GroundingSummary {
  sources: GroundingSource[];
  groundingQueries: string[];
  searchEntryPointHtml?: string;
}

/** Metadata chunks may describe different parts of the same streamed answer. */
export function extractGrounding(metadata: GroundingMetadata[]): GroundingSummary {
  const sources: GroundingSource[] = [];
  const seen = new Set<string>();
  const queries = new Set<string>();
  let searchEntryPointHtml: string | undefined;

  for (const chunk of metadata) {
    for (const query of chunk.webSearchQueries ?? []) {
      if (query.trim()) queries.add(query.trim());
    }
    for (const source of chunk.groundingChunks ?? []) {
      if (source.web?.uri && !seen.has(source.web.uri)) {
        seen.add(source.web.uri);
        sources.push({ uri: source.web.uri, title: source.web.title || source.web.uri, type: 'web' });
      }
      if (source.maps?.uri && !seen.has(source.maps.uri)) {
        seen.add(source.maps.uri);
        sources.push({ uri: source.maps.uri, title: source.maps.title || 'Google Maps', type: 'maps' });
      }
    }
    if (chunk.searchEntryPoint?.renderedContent) searchEntryPointHtml = chunk.searchEntryPoint.renderedContent;
  }

  return { sources, groundingQueries: [...queries], searchEntryPointHtml };
}

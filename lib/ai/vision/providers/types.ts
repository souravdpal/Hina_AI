import type { ImageQuerySpec, VisionImageResult, VisionProviderStatus } from "../types";

export interface ImageProviderRequest {
  query: string;
  spec: ImageQuerySpec;
  limit: number;
  page?: number;
}

export interface ImageProviderResponse {
  provider: string;
  results: VisionImageResult[];
  noCache?: boolean;
}

export interface ImageSearchProvider {
  id: string;
  name: string;
  requiresCredentials: boolean;
  noCache?: boolean;
  isConfigured(): boolean;
  search(request: ImageProviderRequest): Promise<ImageProviderResponse>;
}

export interface MultiProviderSearchResult {
  results: VisionImageResult[];
  statuses: VisionProviderStatus[];
  noCache: boolean;
}

import { InjectionToken } from '@angular/core';

/** Runtime configuration, read from `public/environment.js`. */
export interface KindEnvironment {
  /** Base URL of kind2-webservices, e.g. `/kindservices/`. */
  apiUrl: string;
}

declare global {
  interface Window {
    kindEnvironment?: Partial<KindEnvironment>;
  }
}

export const DEFAULT_API_URL = '/kindservices/';

export function normalizeApiUrl(url: string | undefined | null): string {
  const value = (url ?? '').trim() || DEFAULT_API_URL;
  return value.endsWith('/') ? value : value + '/';
}

export const KIND_ENVIRONMENT = new InjectionToken<KindEnvironment>('KIND_ENVIRONMENT', {
  providedIn: 'root',
  factory: () => ({
    apiUrl: normalizeApiUrl(typeof window === 'undefined' ? null : window.kindEnvironment?.apiUrl),
  }),
});

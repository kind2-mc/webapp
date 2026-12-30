import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';

/** Next to the page: public/examples/, fetched from Kind 2 (scripts/fetch-examples.sh). */
const BASE = 'examples/';

/** Why a file of the app could not be read, fit for display. */
export function describeHttpError(error: unknown): string {
  if (error instanceof HttpErrorResponse) {
    return error.status === 0
      ? 'the page could not reach its server. Check your connection.'
      : `the page's server answered ${error.status}.`;
  }
  return error instanceof Error ? error.message : String(error);
}

/**
 * The example programs, shipped with the app: `index.json` lists their names,
 * and `<name>.luce` is each one. They are asked of the server each time
 * (`no-cache`: unchanged, it answers in a few bytes), so that a browser does
 * not show those of an older version of the app from its cache.
 */
@Injectable({ providedIn: 'root' })
export class Examples {
  private readonly http = inject(HttpClient);

  async names(): Promise<string[]> {
    return firstValueFrom(this.http.get<string[]>(BASE + 'index.json', { cache: 'no-cache' }));
  }

  async code(name: string): Promise<string> {
    return firstValueFrom(
      this.http.get(BASE + encodeURIComponent(name) + '.luce', {
        responseType: 'text',
        cache: 'no-cache',
      }),
    );
  }
}

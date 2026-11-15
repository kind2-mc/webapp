import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom, Observable } from 'rxjs';

import { KIND_ENVIRONMENT } from './config';

/** A failed call to the web service, with a message fit for display. */
export class KindApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'KindApiError';
  }
}

export function describeHttpError(error: unknown): KindApiError {
  if (error instanceof KindApiError) {
    return error;
  }
  if (error instanceof HttpErrorResponse) {
    if (error.status === 0) {
      return new KindApiError('Cannot reach the Kind 2 web service. Check your connection.', 0);
    }
    const body = typeof error.error === 'string' ? error.error.trim() : '';
    // The service answers with plain text; the container answers with an HTML page.
    const isText = body !== '' && !body.startsWith('<');
    return new KindApiError(
      isText ? body : `The Kind 2 web service failed (HTTP ${error.status}).`,
      error.status,
    );
  }
  return new KindApiError(error instanceof Error ? error.message : String(error), 0);
}

/**
 * Client for kind2-webservices: the examples and the programs saved to be
 * shared. Checks and simulations go to the language server (see `Kind2`).
 */
@Injectable({ providedIn: 'root' })
export class KindApi {
  private readonly http = inject(HttpClient);
  private readonly base = inject(KIND_ENVIRONMENT).apiUrl;

  /** Names of the examples bundled with the server. */
  async examples(): Promise<string[]> {
    const response = await this.run(
      this.http.get<{ names: string[] | null }>(this.base + 'examples'),
    );
    return response.names ?? [];
  }

  async example(name: string): Promise<string> {
    const response = await this.run(
      this.http.get<{ code: string | null }>(this.base + 'examples/' + encodeURIComponent(name)),
    );
    return response.code ?? '';
  }

  /** Stores the code on the server and returns the id to share. */
  async saveJob(jobId: string | null, code: string): Promise<string> {
    const response = await this.run(
      this.http.post<{ jobId: string }>(this.base + 'saveJob', { jobId, code }),
    );
    return response.jobId;
  }

  async job(jobId: string): Promise<string> {
    const response = await this.run(
      this.http.get<{ code: string | null }>(this.base + 'getJob/' + encodeURIComponent(jobId)),
    );
    return response.code ?? '';
  }

  private async run<T>(request: Observable<T>): Promise<T> {
    try {
      return await firstValueFrom(request);
    } catch (error) {
      throw describeHttpError(error);
    }
  }
}

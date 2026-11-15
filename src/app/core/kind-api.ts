import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom, Observable } from 'rxjs';

import { KIND_ENVIRONMENT } from './config';
import { WireArgument, WireResults } from './wire';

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
      return new KindApiError('Cannot reach the Kind 2 server. Check your connection.', 0);
    }
    const body = typeof error.error === 'string' ? error.error.trim() : '';
    // The service answers with plain text; the container answers with an HTML page.
    const isText = body !== '' && !body.startsWith('<');
    return new KindApiError(
      isText ? body : `The Kind 2 server failed (HTTP ${error.status}).`,
      error.status,
    );
  }
  return new KindApiError(error instanceof Error ? error.message : String(error), 0);
}

/** Client for kind2-webservices. */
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

  /** Kind 2 options accepted by `verify`, by name. */
  arguments(): Promise<Record<string, WireArgument>> {
    return this.run(this.http.get<Record<string, WireArgument>>(this.base + 'arguments'));
  }

  /** Starts a verification job and returns its id. Poll `results` for the outcome. */
  async verify(jobId: string | null, code: string, args: Record<string, string>): Promise<string> {
    const response = await this.run(
      this.http.post<{ jobId: string }>(this.base + 'verify', { jobId, code, arguments: args }),
    );
    return response.jobId;
  }

  results(jobId: string): Promise<WireResults> {
    return this.run(
      this.http.get<WireResults>(this.base + 'getResults/' + encodeURIComponent(jobId)),
    );
  }

  async cancel(jobId: string): Promise<void> {
    await this.run(
      this.http.get(this.base + 'cancelJob/' + encodeURIComponent(jobId), { responseType: 'text' }),
    );
  }

  /** Lists the streams of the main node, without values. */
  parseCode(jobId: string | null, code: string): Promise<WireResults> {
    return this.run(this.http.post<WireResults>(this.base + 'parseCode', { jobId, code }));
  }

  /** Runs the interpreter. `inputs` maps each input stream to one value per step. */
  simulate(
    jobId: string | null,
    code: string,
    inputs: Record<string, string[]>,
  ): Promise<WireResults> {
    return this.run(this.http.post<WireResults>(this.base + 'simulate', { jobId, code, inputs }));
  }

  /** Stores the code on the server and returns the job id to share. */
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

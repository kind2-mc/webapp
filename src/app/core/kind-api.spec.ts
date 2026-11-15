import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';

import { KIND_ENVIRONMENT, normalizeApiUrl } from './config';
import { KindApi, KindApiError } from './kind-api';

describe('KindApi', () => {
  let api: KindApi;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: KIND_ENVIRONMENT, useValue: { apiUrl: '/api/' } },
      ],
    });
    api = TestBed.inject(KindApi);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('posts the code and the options to verify', async () => {
    const code =
      'node abs(x: real) returns (y: real); let y = if x >= 0.0 then x else -x; --%PROPERTY y >= 0.0; tel';
    const jobId = api.verify('temp_1', code, { smt_solver: 'Z3', timeout: '30' });
    const request = http.expectOne('/api/verify');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({
      jobId: 'temp_1',
      code,
      arguments: { smt_solver: 'Z3', timeout: '30' },
    });
    request.flush({ jobId: 'temp_1' });
    expect(await jobId).toBe('temp_1');
  });

  it('reads examples and saved programs', async () => {
    const names = api.examples();
    http.expectOne('/api/examples').flush({ names: ['Abs', 'Car'] });
    expect(await names).toEqual(['Abs', 'Car']);

    const code = api.job('temp_2');
    http
      .expectOne('/api/getJob/temp_2')
      .flush({ jobId: null, code: 'node a() returns (); let tel' });
    expect(await code).toContain('node a');
  });

  it('sends the inputs of a simulation by stream name', async () => {
    const results = api.simulate(null, 'code', { toggle: ['true', 'false'] });
    const request = http.expectOne('/api/simulate');
    expect(request.request.body).toEqual({
      jobId: null,
      code: 'code',
      inputs: { toggle: ['true', 'false'] },
    });
    request.flush({
      jobId: 'temp_3',
      jobFinished: false,
      Log: null,
      NodeAnalysis: null,
      Execution: null,
    });
    expect((await results).jobId).toBe('temp_3');
  });

  it('reports the message of the service', async () => {
    const failed = api.verify(null, 'x', { nope: '1' }).catch((error: unknown) => error);
    http
      .expectOne('/api/verify')
      .flush('Invalid argument: "nope: 1"', { status: 400, statusText: 'Bad Request' });
    const error = (await failed) as KindApiError;
    expect(error).toBeInstanceOf(KindApiError);
    expect(error.status).toBe(400);
    expect(error.message).toBe('Invalid argument: "nope: 1"');
  });

  it('hides the HTML error pages of the container', async () => {
    const failed = api.parseCode(null, 'x').catch((error: unknown) => error);
    http
      .expectOne('/api/parseCode')
      .flush('<!doctype html><html><body>HTTP Status 500</body></html>', {
        status: 500,
        statusText: 'Server Error',
      });
    expect(((await failed) as KindApiError).message).toBe('The Kind 2 server failed (HTTP 500).');
  });
});

describe('normalizeApiUrl', () => {
  it('defaults to the services on the same host', () => {
    expect(normalizeApiUrl(undefined)).toBe('/kindservices/');
  });

  it('adds the trailing slash', () => {
    expect(normalizeApiUrl('https://kind.cs.uiowa.edu/kindservices')).toBe(
      'https://kind.cs.uiowa.edu/kindservices/',
    );
  });
});

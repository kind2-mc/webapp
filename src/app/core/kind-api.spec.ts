import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';

import { KIND_ENVIRONMENT } from './config';
import { KindApi, KindApiError } from './kind-api';

describe('KindApi', () => {
  let api: KindApi;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: KIND_ENVIRONMENT, useValue: { apiUrl: '/api/', lspUrl: 'ws://test/lsp' } },
      ],
    });
    api = TestBed.inject(KindApi);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('reads the examples', async () => {
    const names = api.examples();
    http.expectOne('/api/examples').flush({ names: ['Abs', 'Car'] });
    expect(await names).toEqual(['Abs', 'Car']);

    const code = api.example('Abs');
    http
      .expectOne('/api/examples/Abs')
      .flush({ jobId: null, code: 'node abs() returns (); let tel' });
    expect(await code).toContain('node abs');
  });

  it('saves a program to share and reads it back', async () => {
    const id = api.saveJob(null, 'node a() returns (); let tel');
    const request = http.expectOne('/api/saveJob');
    expect(request.request.body).toEqual({ jobId: null, code: 'node a() returns (); let tel' });
    request.flush({ jobId: 'temp_1' });
    expect(await id).toBe('temp_1');

    const code = api.job('temp_1');
    http
      .expectOne('/api/getJob/temp_1')
      .flush({ jobId: null, code: 'node a() returns (); let tel' });
    expect(await code).toContain('node a');
  });

  it('reports the message of the service', async () => {
    const failed = api.job('temp_nope').catch((error: unknown) => error);
    http
      .expectOne('/api/getJob/temp_nope')
      .flush('could not find job with id: temp_nope', { status: 404, statusText: 'Not Found' });
    const error = (await failed) as KindApiError;
    expect(error).toBeInstanceOf(KindApiError);
    expect(error.status).toBe(404);
    expect(error.message).toBe('could not find job with id: temp_nope');
  });

  it('hides the HTML error pages of the container', async () => {
    const failed = api.examples().catch((error: unknown) => error);
    http
      .expectOne('/api/examples')
      .flush('<!doctype html><html><body>HTTP Status 500</body></html>', {
        status: 500,
        statusText: 'Server Error',
      });
    expect(((await failed) as KindApiError).message).toBe(
      'The Kind 2 web service failed (HTTP 500).',
    );
  });
});

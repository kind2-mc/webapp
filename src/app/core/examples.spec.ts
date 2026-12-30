import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';

import { Examples, describeHttpError } from './examples';

describe('Examples', () => {
  let examples: Examples;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    examples = TestBed.inject(Examples);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('reads the names and the programs next to the page', async () => {
    const names = examples.names();
    http.expectOne('examples/index.json').flush(['Abs', 'Car']);
    expect(await names).toEqual(['Abs', 'Car']);

    const code = examples.code('Abs');
    http.expectOne('examples/Abs.luce').flush('node abs() returns (); let tel');
    expect(await code).toContain('node abs');
  });

  it('describes a failure', () => {
    expect(describeHttpError(new HttpErrorResponse({ status: 404 }))).toBe(
      "the page's server answered 404.",
    );
    expect(describeHttpError(new HttpErrorResponse({ status: 0 }))).toContain('connection');
  });
});

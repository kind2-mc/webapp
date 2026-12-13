import { provideHttpClient, withFetch } from '@angular/common/http';
import { ApplicationConfig, provideBrowserGlobalErrorListeners } from '@angular/core';

export const appConfig: ApplicationConfig = {
  // withFetch: the requests take `cache` (examples.ts)
  providers: [provideBrowserGlobalErrorListeners(), provideHttpClient(withFetch())],
};

# kind2-webclient

Web client for the [Kind 2](https://kind2-mc.github.io/kind2/) model checker:
write Lustre, check its properties, look at counterexamples, simulate.

Built with Angular 22 and Monaco, the editor of VS Code. It talks to
[kind2-webservices](https://github.com/kind2-mc/kind2-webservices).

## Run it locally

```sh
npm install
npm run backend    # terminal 1: web service at http://localhost:8080/kindservices/
npm start          # terminal 2: client at http://localhost:4200/
```

`npm run backend` needs Java and Maven. It downloads the latest Kind 2 release,
Z3 and Tomcat 9 into `.backend/` (nothing is built from source except the web
service), then builds and runs `../kind2-webservices`.

```sh
KIND2_VERSION=3.0.0 npm run backend                          # a specific Kind 2
KIND2_WEBSERVICES_DIR=~/src/kind2-webservices npm run backend
rm -rf .backend/kind2 && npm run backend                     # upgrade Kind 2
```

No local web service? Send the requests to a deployed one, in `proxy.conf.json`:

```json
{ "/kindservices": { "target": "https://kind.cs.uiowa.edu", "secure": true, "changeOrigin": true } }
```

## Test

```sh
npm test                           # unit tests
npx playwright install chromium    # once
npm run e2e                        # end-to-end tests, need `npm run backend`
```

```sh
PW_CHANNEL=chrome npm run e2e                        # use the installed Chrome
BASE_URL=http://localhost:8080/app/ npm run e2e      # test a deployed copy
```

## Deploy

```sh
npm run build
```

Copy the content of `dist/kind2-webclient/browser/` to the web server, in the
same directory as before (`webapps/app` of Tomcat on milner). The app works
from any path.

The address of the web service is in `environment.js`, next to `index.html`.
Edit it on the server; no rebuild is needed.

```js
window.kindEnvironment = { apiUrl: '/kindservices/' };      // production (default)
window.kindEnvironment = { apiUrl: '/kindservices-dev/' };  // development services
```

## Links

Links from the previous client still work.

```
https://kind.cs.uiowa.edu/app/#examples/StopwatchSpec    an example
https://kind.cs.uiowa.edu/app/#temp_1b2c3d...            a shared program
```

## Code

```
src/app/core/       state and logic: web service client, results, simulation, options
src/app/editor/     the Monaco editor and Lustre highlighting
src/app/panels/     examples, results, simulation, log, options
src/app/ui/         result icons
e2e/                end-to-end tests
scripts/backend.sh  local web service
```

The results tree, the result icons and the simulation table follow the
[Kind 2 extension for VS Code](https://github.com/kind2-mc/vscode-kind2).

## Editor

Lustre is highlighted with the grammar of the VS Code extension. To update it:

```sh
cp ../vscode-kind2/syntaxes/lustre.tmLanguage.json src/app/editor/
```

Monaco is pinned to a nightly build, `0.58.0-dev-20261111`, because it bundles
DOMPurify 3.4.17. The latest stable release, 0.57.0, bundles 3.4.15, which
`npm audit` flags. Go back to stable once a release passes the audit:

```sh
npm install --save-exact monaco-editor@latest && npm audit
```

## Known issue

Kind 2 v3.0.0 crashes when it interprets zero steps of a node that has a
contract or a subrange type, so `parseCode` answers 500 for programs like
`StopwatchSpec`. The client then asks for a one-step simulation instead
(`discoverSignals` in `src/app/core/workspace.ts`).

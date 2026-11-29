# kind2-webclient

Web client for the [Kind 2](https://kind2-mc.github.io/kind2/) model checker.
It does in a browser what the
[Kind 2 extension for VS Code](https://github.com/kind2-mc/vscode-kind2) does:
check, simulate and explain each node of a Lustre program.

Built with Angular 22 and Monaco, the editor of VS Code.

## Servers

The client talks to two servers.

| Server | For | Default address |
| --- | --- | --- |
| [kind2-language-server](https://github.com/kind2-mc/kind2-language-server), through its WebSocket gateway | checks, simulations, errors while typing | `lsp`, next to the page |
| [kind2-webservices](https://github.com/kind2-mc/kind2-webservices) | examples, shared programs | `/kindservices/` |

Example: a page at `https://kind.cs.uiowa.edu/app/` uses
`wss://kind.cs.uiowa.edu/app/lsp` and `https://kind.cs.uiowa.edu/kindservices/`.

## Run it locally

```sh
npm install
npm run backend    # terminal 1: both servers
npm start          # terminal 2: client at http://localhost:4200/
```

`npm run backend` needs Java, Maven and Node. It downloads prebuilt releases of
Kind 2, Z3, Tomcat 9 and the language server into `.backend/`, builds
`../kind2-webservices`, and runs:

```
http://localhost:8080/kindservices/    kind2-webservices
ws://localhost:3001/lsp                the language server, behind scripts/lsp-gateway.mjs
```

```sh
KIND2_VERSION=3.0.0 npm run backend                # a release of Kind 2 instead of the main branch
LSP_VERSION=0.11.0 npm run backend                 # a release of the language server
KIND2_WEBSERVICES_DIR=~/src/kind2-webservices npm run backend
rm -rf .backend/kind2 && npm run backend           # download Kind 2 again
```

Kind 2 defaults to `latest`, the build of its main branch: the language server
passes `-ijson` on every run, and `--no_include` in safe mode. Kind 2 v3.0.0 has
neither.

`scripts/lsp-gateway.mjs` is for your own machine only. It runs Kind 2
directly; the gateway of kind2-language-server, used in production, runs it in
a Docker container (safe mode).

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

Check a language server gateway, as a page of a given origin would use it:

```sh
node scripts/lsp-probe.mjs                                                          # the local one
node scripts/lsp-probe.mjs wss://kind.cs.uiowa.edu/app/lsp https://kind.cs.uiowa.edu
```

## Kind 2 in WebAssembly

`scripts/build-kind2-wasm.sh` builds Kind 2 and cvc5 for WebAssembly into
`public/kind2/`, from source. It needs [opam](https://opam.ocaml.org); it
installs OCaml, wasm_of_ocaml and Emscripten into `.cache/`. The first build
takes about 40 minutes.

```sh
scripts/build-kind2-wasm.sh
node scripts/kind2-wasm/run-kind2.cjs public/kind2 --timeout 60 .cache/src/kind2/examples/two_counters.lus
# <Success> Property InvProp[L24C3] is valid by inductive step after 0.682s.
```

**Browser** in the header runs Kind 2 there instead of on the language server:
`src/app/core/lsp/browser-server.ts` answers the requests of the client as the
server does, and runs Kind 2 in a Web Worker for each (`public/kind2/worker.js`).
`engine` in `environment.js` chooses where Kind 2 runs until the user does.

```sh
KIND2_ENGINE=browser npm run e2e     # the end-to-end tests, with Kind 2 in the browser
```

| Native Kind 2 | In WebAssembly (`scripts/kind2-wasm/`) |
| --- | --- |
| Starts cvc5 or Z3 processes | cvc5 is a library in the same worker (`cvc5-text.cpp`, `Cvc5Wasm`) |
| Runs its engines in parallel domains | The engines take turns, as fibers (`Fibers`, `Domain`, `Thread`) |
| Stops at a timeout with `SIGALRM` | The supervisor checks the clock; each check has a time limit |

`kind2.patch` holds the changes to Kind 2. To check that it answers as native
Kind 2 on Kind 2's regression tests:

```sh
NATIVE=path/to/kind2 CVC5=path/to/cvc5 scripts/kind2-wasm/compare-kind2.sh
# success/arrays.lus    0  0.4s   0  1.1s  SAME
```

On the 1,218 programs, with a timeout of 20 s, 1,180 get the same result. 18
get the expected result in WebAssembly and not natively, 20 natively and not in
WebAssembly, which ran out of time: it takes about 6 times as long. The cut set
searches that Kind 2 completes with Z3 it may not complete with cvc5.

## Deploy

```sh
npm run build
```

Copy the content of `dist/kind2-webclient/browser/` to the web server, in the
same directory as before (`webapps/app` of Tomcat on milner). The app works
from any path.

The addresses of the servers are in `environment.js`, next to `index.html`.
Edit it on the server; no rebuild is needed.

```js
window.kindEnvironment = {
  apiUrl: '/kindservices/',                    // or '/kindservices-dev/'
  lspUrl: 'lsp',                               // or 'wss://kind.cs.uiowa.edu/app/lsp'
};
```

The gateway of the language server must:

- allow the origin of the page. Example: `KIND2_ALLOWED_ORIGINS=https://kind.cs.uiowa.edu`
- run a build of Kind 2 from its main branch (see above)

## Links

Links from the previous client still work.

```
https://kind.cs.uiowa.edu/app/#examples/StopwatchSpec    an example
https://kind.cs.uiowa.edu/app/#temp_1b2c3d...            a shared program
```

## Features of the VS Code extension

| VS Code extension | Here |
| --- | --- |
| Code lenses: Check Properties, Check Minimal Cut Set, Check Realizability, Simulate, Raw Output, Show in Explorer, Cancel | the same lenses, above each component |
| "Properties" view: component > analysis > property | Properties tab |
| Show trace (counterexample, deadlock) | the icon next to a property or analysis |
| Merit assignment (IVC), blame assignment (MCS) | under the analysis; the selected set is marked in the editor |
| Result icons in the margin | the same icons |
| Simulation view, with enum, record and array inputs | Simulation tab |
| "Kind 2 Settings" view and `kind2.*` settings | Settings tab |
| Errors while typing, outline, go to definition | the same: squiggles, `Ctrl+Shift+O`, `F12` |
| Lustre grammar, brackets, `let ... tel` snippet | the same files |

Not the same:

- **Raw Output** shows the results as JSON. VS Code runs Kind 2 in a terminal;
  a browser has none.
- **Paths** (`kind2_path`, solver executables, `output_dir`) and the options
  that only write files on the server (`testgen`, `certif`) have no setting:
  a public server ignores them.
- **`include`** of other files does not work: the page has one program.

Added here: the **Check** button checks every node that no other node calls,
like running `kind2 file.lus`.

## Code

```
src/app/core/        state and logic
  lsp/               connection to the language server
  kind2.ts           components, checks, traces (Kind2.ts of the extension)
  model.ts           results (treeNode.ts of the extension)
  interpretation.ts  simulation (the interpreter of the extension)
  settings.ts        the kind2.* settings of the extension
src/app/editor/      the Monaco editor, Lustre highlighting, code lenses
src/app/panels/      examples, properties, simulation, log, settings
src/app/ui/          result icons
e2e/                 end-to-end tests
scripts/             local servers
```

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

## Known issues

Six examples of kind2-webservices do not parse with the main branch of Kind 2:
`5810`, `Alur`, `Array`, `Const123`, `Factorial`, `Fibonacci`. Example:
`_` as a variable name is no longer accepted.

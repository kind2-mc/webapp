# Kind 2 web app

The [Kind 2](https://kind2-mc.github.io/kind2/) model checker in a web page,
at <https://kind2-mc.github.io/webapp/>.
It does what the
[Kind 2 extension for VS Code](https://github.com/kind2-mc/vscode-kind2) does
(check, simulate and explain each node of a Lustre program), and Kind 2 runs
in the browser, in WebAssembly, with cvc5 or Z3 as its solver. There is no
server: the app is a set of static files.

Built with Angular 22 and Monaco, the editor of VS Code.

## Run it locally

```sh
npm install
scripts/fetch-examples.sh       # the examples, from Kind 2
scripts/build-kind2-wasm.sh    # once: Kind 2, cvc5 and Z3 into public/kind2/ (see below)
npm start                      # http://localhost:4200/
```

## Test

```sh
npm test                           # unit tests
npx playwright install chromium    # once
npm run e2e                        # end-to-end tests, with Kind 2 in public/kind2/
```

```sh
PW_CHANNEL=chrome npm run e2e                         # use the installed Chrome
BASE_URL=https://example.org/kind2/ npm run e2e       # test a deployed copy
```

## Kind 2 in WebAssembly

`scripts/build-kind2-wasm.sh` builds Kind 2, cvc5 and Z3 for WebAssembly into
`public/kind2/`, from source, from a commit of
[kind2-mc/kind2](https://github.com/kind2-mc/kind2). It needs [opam](https://opam.ocaml.org); it
installs OCaml, wasm_of_ocaml and Emscripten into `.cache/`. The first build
takes about an hour.

```sh
scripts/build-kind2-wasm.sh
node scripts/kind2-wasm/run-kind2.cjs public/kind2 --timeout 60 .cache/src/kind2/examples/two_counters.lus
# <Success> Property InvProp[L24C3] is valid by inductive step after 0.682s.
```

The page talks to Kind 2 as the VS Code extension talks to
kind2-language-server: `src/app/core/lsp/browser-server.ts` answers those
requests in the page, and runs Kind 2 in a Web Worker for each
(`public/kind2/worker.js`). The solver is Z3 when it is the main SMT solver of
the settings, cvc5 otherwise; the page fetches the `.wasm` of the one a run
needs.

| Native Kind 2 | In WebAssembly |
| --- | --- |
| Starts solver processes | cvc5 or Z3 is a library in the same worker (`cvc5-text.cpp`, `z3-text.cpp`) |
| Runs its engines in parallel domains | The engines take turns, as fibers |
| Stops at a timeout with `SIGALRM` | The supervisor checks the clock; each check has a time limit |

Z3 in WebAssembly has no threads, so it checks its time limit as it works
(`Z3_POLLING_TIMER`). `z3-polling-timer.patch` makes it check the limit in
nonlinear arithmetic too, where a check otherwise never stops, and keeps a time
limit inside another one from cutting the outer one short
([Z3 issue 12126](https://github.com/Z3Prover/z3/issues/12126)).
`z3-eval-no-list.patch` lets a program declare its own `List` sort
([Z3 issue 12127](https://github.com/Z3Prover/z3/issues/12127)).

Kind 2 builds for WebAssembly with `dune build --profile wasm
src/wasm/kind2.bc.wasm.js` (`src/platform/wasm` in its source). To check that
it answers as native Kind 2 on Kind 2's regression tests:

```sh
NATIVE=path/to/kind2 CVC5=path/to/cvc5 scripts/kind2-wasm/compare-kind2.sh
SOLVER=Z3 NATIVE=path/to/kind2 Z3=path/to/z3 scripts/kind2-wasm/compare-kind2.sh
# success/arrays.lus    0  0.4s   0  1.1s  SAME
```

Both use the solver for the interpolation of IC3IA too (`--smt_itp_solver`),
since the browser has no MathSAT or SMTInterpol.

On the 1,329 programs, with a timeout of 30 s, 1,320 get the same result with
cvc5 1.5.0 and 1,324 with Z3 5.5.0. The others run out of time in WebAssembly.

## Deploy

Each push to `main` publishes the app at <https://kind2-mc.github.io/webapp/>
(`.github/workflows/deploy.yml`): the workflow builds Kind 2, cvc5 and Z3 in
WebAssembly, runs the unit and end-to-end tests, builds the app, and deploys
it to GitHub Pages. The WebAssembly build takes one to two hours; it is cached
by the inputs of `scripts/build-kind2-wasm.sh`, so it runs again only when
they change. A pull request runs the same build and tests, without deploying.

To host it elsewhere:

```sh
scripts/build-kind2-wasm.sh
npm run build
```

Copy the content of `dist/kind2-webapp/browser/` to any web server, in any
directory: the app works from any path, and needs nothing but its files. The
`.wasm` files are about 20 MB each; a server that compresses them saves most
of it.

## Examples and links

The examples live in `examples/webapp/` of [Kind 2](https://github.com/kind2-mc/kind2),
one `<Name>.luce` each. `scripts/fetch-examples.sh` copies them to
`public/examples/` and writes their names to `index.json`; the workflow runs it at
each build, and Kind 2 triggers a build when they change. Run it once to work
locally. To add an example, add it to Kind 2.

```
https://example.org/kind2/#examples/StopwatchSpec    an example
https://example.org/kind2/#program/S0ksSs0r...       a program
```

A link to a program holds the program itself, compressed
(`src/app/core/share-link.ts`): nothing is stored anywhere, and the link works
as long as the app does. Links of the previous web client (`#temp_...`) kept
the program on its server; the app says that they no longer work.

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
  that only write files (`testgen`, `certif`) have no setting.
- **Solvers** are cvc5 and Z3, the two in the browser.
- **`include`** of other files does not work: the page has one program.

Added here: the **Check** button checks every node that no other node calls,
like running `kind2 file.lus`.

## Code

```
src/app/core/        state and logic
  lsp/               Kind 2 in WebAssembly, behind a language server in the page
  kind2.ts           components, checks, traces (Kind2.ts of the extension)
  model.ts           results (treeNode.ts of the extension)
  interpretation.ts  simulation (the interpreter of the extension)
  settings.ts        the kind2.* settings of the extension
  examples.ts        the examples, public/examples/
  share-link.ts      a program in a link
src/app/editor/      the Monaco editor, Lustre highlighting, code lenses
src/app/panels/      examples, properties, simulation, log, settings
src/app/ui/          result icons
public/examples/     the examples (fetched, not in git)
e2e/                 end-to-end tests
scripts/             the build of Kind 2 for WebAssembly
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

## License

[Apache-2.0](LICENSE). The examples, fetched from Kind 2, come from
kind2-webservices, under the same license.

The site built from it also includes, each under its own license:

| Part | License |
| --- | --- |
| [Kind 2](https://github.com/kind2-mc/kind2) | Apache-2.0 |
| [cvc5](https://github.com/cvc5/cvc5), with CaDiCaL | BSD-3-Clause, MIT |
| GMP, MPFR and libpoly, linked into cvc5 | LGPL-3.0 |
| [Z3](https://github.com/Z3Prover/z3) | MIT |
| Angular, Monaco | MIT |

The site lists them, with their texts, in `licenses.html` (linked from the
status bar, and from the menu on phones): `scripts/build-kind2-wasm.sh` copies
the license texts into `public/kind2/licenses/`, and `npm run build` copies
those of the npm packages, collected by Angular, to `3rdpartylicenses.txt`. The
build script rebuilds all of them from source, with the changes made to cvc5
and Z3 (`scripts/kind2-wasm/`).

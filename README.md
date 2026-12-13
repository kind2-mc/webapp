# kind2-webapp

The [Kind 2](https://kind2-mc.github.io/kind2/) model checker in a web page.
It does what the
[Kind 2 extension for VS Code](https://github.com/kind2-mc/vscode-kind2) does
(check, simulate and explain each node of a Lustre program), and Kind 2 runs
in the browser, in WebAssembly, with cvc5 or Z3 as its solver. There is no
server: the app is a set of static files.

Built with Angular 22 and Monaco, the editor of VS Code.

## Run it locally

```sh
npm install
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
`public/kind2/`, from source, from the `wasm` branch of
[kind2-mc/kind2](https://github.com/kind2-mc/kind2/tree/wasm). It needs [opam](https://opam.ocaml.org); it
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

On the 1,329 programs, with a timeout of 30 s, 1,315 get the same result with
cvc5 and 1,324 with Z3. The others run out of time in WebAssembly.

## Deploy

```sh
scripts/build-kind2-wasm.sh
npm run build
```

Copy the content of `dist/kind2-webapp/browser/` to any web server, in any
directory: the app works from any path, and needs nothing but its files. The
`.wasm` files are about 20 MB each; a server that compresses them saves most
of it.

## Examples and links

The examples are files of the app, in `public/examples/`: one `<Name>.lus`
each, and their names in `index.json`. To add one, add both.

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
public/examples/     the examples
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

## Known issues

Six examples do not parse with the main branch of Kind 2: `5810`, `Alur`,
`Array`, `Const123`, `Factorial`, `Fibonacci`. Example: `_` as a variable name
is no longer accepted.

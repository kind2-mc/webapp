// Runs Kind 2 once in a Web Worker, with cvc5 or Z3 as its solver. The build
// copies it to public/kind2/worker.js, next to kind2.js, kind2-cvc5.js and
// kind2-z3.js.
//
//   const worker = new Worker('kind2/worker.js');
//   worker.onmessage = ({ data }) => console.log(data);
//   worker.postMessage({ args: ['-json', '/input.lus'], files: { '/input.lus': program } });
//   // { type: 'output', fd: 1, text: '[{"objectType" : "kind2Options", ...' }
//   // { type: 'exit', code: 0 }
//
// `solver` is 'cvc5' (the default) or 'z3', the one Kind 2 is given with
// --smt_solver; `module` may be a WebAssembly.Module of its .wasm, compiled
// once by the page.

/* global createCvc5, createZ3 */

// What Kind 2 calls for a solver (SolverProcess in its source): kind2Cvc5 or kind2Z3
function bridge(emModule, prefix) {
  return {
    create: (options) => emModule.ccall(`${prefix}_new`, 'number', ['string'], [options]),
    eval: (id, text, ms) =>
      emModule.ccall(`${prefix}_eval`, 'string', ['number', 'string', 'number'], [id, text, ms]),
    delete: (id) => emModule.ccall(`${prefix}_delete`, null, ['number'], [id]),
    version: () => emModule.ccall(`${prefix}_version`, 'string', [], []),
  };
}

function base64(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

self.onmessage = async ({ data }) => {
  const { args, files = {}, solver = 'cvc5', module } = data;
  try {
    const z3 = solver === 'z3';
    importScripts(z3 ? 'kind2-z3.js' : 'kind2-cvc5.js');
    const create = z3 ? createZ3 : createCvc5;
    const emModule = await create(
      module
        ? {
            instantiateWasm(imports, done) {
              WebAssembly.instantiate(module, imports).then((instance) => done(instance, module));
              return {};
            },
          }
        : {},
    );
    if (z3) self.kind2Z3 = bridge(emModule, 'kind2_z3');
    else self.kind2Cvc5 = bridge(emModule, 'kind2_cvc5');
    // What the loader reads instead of a command line (patch-loader.py)
    self.kind2Argv = ['kind2', ...args];
    self.kind2Files = Object.fromEntries(
      Object.entries(files).map(([path, text]) => [path, base64(text)]),
    );
    self.kind2Write = (fd, text) => postMessage({ type: 'output', fd, text });
    self.kind2Exit = (code) => postMessage({ type: 'exit', code });
    importScripts('kind2.js');
  } catch (error) {
    postMessage({ type: 'output', fd: 2, text: String(error?.stack ?? error) });
    postMessage({ type: 'exit', code: 1 });
  }
};

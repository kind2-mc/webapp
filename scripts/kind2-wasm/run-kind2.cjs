// Runs Kind 2 in WebAssembly in Node, with cvc5 in WebAssembly as its solver:
//
//   node scripts/kind2-wasm/run-kind2.cjs <folder of kind2.js and kind2-cvc5.js> [arguments of kind2]
//   node scripts/kind2-wasm/run-kind2.cjs public/kind2 -json --timeout 60 file.lus
const path = require('node:path');

const dir = path.resolve(process.argv[2]);
const createCvc5 = require(path.join(dir, 'kind2-cvc5.js'));

(async () => {
  const cvc5 = await createCvc5();
  // What Kind 2 calls for its solver (Cvc5Wasm in its source)
  globalThis.kind2Cvc5 = {
    create: (options) => cvc5.ccall('kind2_cvc5_new', 'number', ['string'], [options]),
    eval: (id, text, ms) =>
      cvc5.ccall('kind2_cvc5_eval', 'string', ['number', 'string', 'number'], [id, text, ms]),
    delete: (id) => cvc5.ccall('kind2_cvc5_delete', null, ['number'], [id]),
    version: () => cvc5.ccall('kind2_cvc5_version', 'string', [], []),
  };
  process.argv = [process.argv[0], path.join(dir, 'kind2.js'), ...process.argv.slice(3)];
  require(path.join(dir, 'kind2.js'));
})();

// Runs Kind 2 in WebAssembly in Node, with cvc5 and Z3 in WebAssembly as its
// solvers (Kind 2 chooses Z3 when it may: --smt_solver cvc5 for cvc5):
//
//   node scripts/kind2-wasm/run-kind2.cjs <folder of kind2.js, kind2-cvc5.js, kind2-z3.js> [arguments of kind2]
//   node scripts/kind2-wasm/run-kind2.cjs public/kind2 -json --timeout 60 --smt_solver Z3 file.lus
//
// A solver whose .js is not in the folder is not given to Kind 2.
const fs = require('node:fs');
const path = require('node:path');

const dir = path.resolve(process.argv[2]);

// What Kind 2 calls for a solver (SolverProcess in its source)
function bridge(emModule, prefix) {
  return {
    create: (options) => emModule.ccall(`${prefix}_new`, 'number', ['string'], [options]),
    eval: (id, text, ms) =>
      emModule.ccall(`${prefix}_eval`, 'string', ['number', 'string', 'number'], [id, text, ms]),
    delete: (id) => emModule.ccall(`${prefix}_delete`, null, ['number'], [id]),
    version: () => emModule.ccall(`${prefix}_version`, 'string', [], []),
  };
}

const solvers = [
  { file: 'kind2-cvc5.js', global: 'kind2Cvc5', prefix: 'kind2_cvc5' },
  { file: 'kind2-z3.js', global: 'kind2Z3', prefix: 'kind2_z3' },
];

(async () => {
  for (const { file, global, prefix } of solvers) {
    const js = path.join(dir, file);
    if (fs.existsSync(js)) globalThis[global] = bridge(await require(js)(), prefix);
  }
  process.argv = [process.argv[0], path.join(dir, 'kind2.js'), ...process.argv.slice(3)];
  require(path.join(dir, 'kind2.js'));
})();

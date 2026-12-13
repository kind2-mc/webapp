"""Lets a page run the kind2.js of wasm_of_ocaml in a Web Worker (worker.js).

In a browser the loader takes ["a.out"] as arguments, writes to the console,
reads only the files embedded in it, and exits silently. After this, it takes
them from the worker:

  globalThis.kind2Argv = ["kind2", "-json", "/input.lus"]
  globalThis.kind2Files = {"/input.lus": "<base64>"}
  globalThis.kind2Write = (fd, text) => ...
  globalThis.kind2Exit = (code) => ...

  python3 -I scripts/kind2-wasm/patch-loader.py public/kind2/kind2.js
"""

import sys

path = sys.argv[1]
text = open(path, encoding="utf-8").read()

patches = [
    ('argv:()=>g?globalThis.process.argv.slice(1):["a.out"]',
     'argv:()=>g?globalThis.process.argv.slice(1):(globalThis.kind2Argv||["a.out"])'),
    ('console[a===2?"error":"log"](',
     '(globalThis.kind2Write||((a,t)=>console[a===2?"error":"log"](t))).bind(null,a)('),
    ("exit:a=>g&&globalThis.process.exit(a)",
     "exit:a=>{globalThis.kind2Exit?.(a);return g&&globalThis.process.exit(a)}"),
    ('"src":"kind2.bc.wasm.assets"}',
     '"src":"kind2.bc.wasm.assets","files":globalThis.kind2Files}'),
]
for old, new in patches:
    if text.count(old) != 1:
        sys.exit(f"patch-loader: {old!r} found {text.count(old)} times in {path}")
    text = text.replace(old, new)
open(path, "w", encoding="utf-8").write(text)

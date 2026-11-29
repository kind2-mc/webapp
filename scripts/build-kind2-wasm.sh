#!/usr/bin/env bash
#
# Builds Kind 2 for WebAssembly, with cvc5 as its solver, into public/kind2/:
#
#   kind2.js  kind2.assets/   Kind 2, compiled by wasm_of_ocaml
#   kind2-cvc5.js  .wasm      cvc5, as a library that takes SMT-LIB text (kind2-wasm/cvc5-text.cpp)
#   worker.js                 runs Kind 2 once in a Web Worker (kind2-wasm/worker.js)
#   versions.json             what was built
#
#   scripts/build-kind2-wasm.sh
#   node scripts/kind2-wasm/run-kind2.cjs public/kind2 --timeout 60 file.lus   # in Node
#
# Kind 2 starts solvers as processes and runs its engines in parallel domains;
# WebAssembly has neither. kind2-wasm/kind2.patch makes it call cvc5 in the
# same worker (Cvc5Wasm), and kind2-wasm/ocaml/ runs its domains and threads
# as fibers that take turns (Fibers, Domain, Thread, Condition).
#
# Needs: git, curl, make, cmake, python3, and opam (https://opam.ocaml.org).
# Installs into .cache/: the opam switch kind2-wasm (OCaml, wasm_of_ocaml) and
# Emscripten 6.0.3, the last one whose installer runs on Python 3.9.

set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
HERE="$ROOT/scripts/kind2-wasm"
CACHE="$ROOT/.cache"
SRC="$CACHE/src"
OUT="$ROOT/public/kind2"

KIND2_COMMIT=c080a232181bf571f090f58cc5b70a23e3a5fa24
CVC5_VERSION=1.4.2
OCAML_VERSION=5.5.2
WASM_OF_OCAML_VERSION=6.5.0
EMSDK_VERSION=${EMSDK_VERSION:-6.0.3}
SWITCH=kind2-wasm

die() { echo "error: $*" >&2; exit 1; }
step() { echo; echo "=== $*"; }
cores() { getconf _NPROCESSORS_ONLN 2>/dev/null || echo 4; }
# Paths of this machine stay out of the binaries
NO_PATHS="-ffile-prefix-map=$HOME=~"

export PATH="$HOME/.local/bin:$PATH"
command -v opam >/dev/null || die "opam is required: https://opam.ocaml.org/doc/Install.html"
mkdir -p "$SRC" "$OUT"

emsdk() {
  if [ ! -d "$CACHE/emsdk" ]; then
    git clone --quiet https://github.com/emscripten-core/emsdk.git "$CACHE/emsdk"
  fi
  if [ "$(cat "$CACHE/emsdk/.installed" 2>/dev/null)" != "$EMSDK_VERSION" ]; then
    step "Emscripten $EMSDK_VERSION"
    (cd "$CACHE/emsdk" && git fetch --quiet --tags && git checkout --quiet "$EMSDK_VERSION" \
      && ./emsdk install "$EMSDK_VERSION" && ./emsdk activate "$EMSDK_VERSION" >/dev/null)
    echo "$EMSDK_VERSION" > "$CACHE/emsdk/.installed"
  fi
  # shellcheck disable=SC1091
  source "$CACHE/emsdk/emsdk_env.sh" >/dev/null 2>&1
  command -v emcc >/dev/null || die "emcc is not available"
}

ocaml() {
  if ! opam switch list --short 2>/dev/null | grep -qx "$SWITCH"; then
    step "OCaml $OCAML_VERSION (opam switch $SWITCH)"
    opam option --global depext=false >/dev/null
    opam switch create "$SWITCH" "ocaml-base-compiler.$OCAML_VERSION" -y
  fi
  opam install --switch="$SWITCH" -y dune dune-build-info menhir num yojson \
    "js_of_ocaml.$WASM_OF_OCAML_VERSION" "wasm_of_ocaml-compiler.$WASM_OF_OCAML_VERSION" >/dev/null
  eval "$(opam env --switch="$SWITCH")"
}

# cvc5's libraries, built for WebAssembly; then the wrapper that Kind 2 calls.
cvc5() {
  local dir="$SRC/cvc5" build="$SRC/cvc5/build-wasm"
  if [ "$(cat "$dir/.version" 2>/dev/null)" != "$CVC5_VERSION" ]; then
    step "cvc5 $CVC5_VERSION source"
    rm -rf "$dir" && mkdir -p "$dir"
    curl --fail --location --silent --show-error \
      "https://github.com/cvc5/cvc5/archive/refs/tags/cvc5-$CVC5_VERSION.tar.gz" \
      | tar -xz -C "$dir" --strip-components 1
    # cvc5 refuses Emscripten < 6.0.8, whose getrusage() writes past its
    # struct. The wrapper defines its own getrusage(), which is linked first.
    sed -i.bak '/if(EMSCRIPTEN_VERSION VERSION_LESS "6.0.8")/,/^  endif()$/d' "$dir/CMakeLists.txt"
    # Native WebAssembly exceptions: those through JavaScript make every call
    # that may throw go through JavaScript, several times slower.
    sed -i.bak 's/add_check_cxx_flag("-fexceptions")/add_check_cxx_flag("-fwasm-exceptions")/' "$dir/CMakeLists.txt"
    sed -i.bak 's/ -fexceptions")/ -fwasm-exceptions")/' "$dir/cmake/FindCaDiCaL.cmake" "$dir/cmake/FindPoly.cmake"
    echo "$CVC5_VERSION" > "$dir/.version"
  fi
  if [ ! -f "$build/src/parser/libcvc5parser.a" ]; then
    step "cvc5 $CVC5_VERSION libraries (takes a while the first time)"
    (cd "$dir" && CFLAGS="$NO_PATHS" CXXFLAGS="$NO_PATHS" ./configure.sh unrestricted --static \
      --static-binary --auto-download --wasm=WASM \
      --wasm-flags='-sALLOW_MEMORY_GROWTH=1 -fwasm-exceptions' --name=build-wasm >/dev/null \
      && make -C build-wasm -j"$(cores)" cvc5parser >/dev/null)
  fi
  step "cvc5 for Kind 2"
  local libs=(
    "$build/src/parser/libcvc5parser.a" "$build/src/libcvc5.a"
    "$build/deps/lib/libpicpolyxx.a" "$build/deps/lib/libpicpoly.a" "$build/deps/lib/libcadical.a"
    "$build/deps/lib/libgmpxx.a" "$build/deps/lib/libgmp.a" "$build/deps/lib/libmpfr.a"
  )
  em++ -O3 -std=c++17 -fwasm-exceptions $NO_PATHS -I "$dir/include" -I "$build/include" \
    -I "$build/deps/include" "$HERE/cvc5-text.cpp" "${libs[@]}" \
    -sMODULARIZE=1 -sEXPORT_NAME=createCvc5 -sENVIRONMENT=web,worker,node \
    -sALLOW_MEMORY_GROWTH=1 -sMAXIMUM_MEMORY=4GB -sINITIAL_MEMORY=64MB -sSTACK_SIZE=16MB \
    -Wl,--stack-first -sEXPORTED_RUNTIME_METHODS=ccall \
    -sEXPORTED_FUNCTIONS=_kind2_cvc5_new,_kind2_cvc5_eval,_kind2_cvc5_delete,_kind2_cvc5_version \
    -o "$OUT/kind2-cvc5.js" 2> >(grep -v wasm64 >&2)
}

kind2() {
  local dir="$SRC/kind2"
  if [ "$(git -C "$dir" rev-parse HEAD 2>/dev/null)" != "$KIND2_COMMIT" ]; then
    step "Kind 2 ${KIND2_COMMIT:0:7} source"
    rm -rf "$dir"
    git clone --quiet https://github.com/kind2-mc/kind2.git "$dir"
    git -C "$dir" checkout --quiet "$KIND2_COMMIT"
  fi
  step "Kind 2 for WebAssembly"
  git -C "$dir" checkout --quiet -- . && git -C "$dir" clean -fdq src
  git -C "$dir" apply "$HERE/kind2.patch"
  mkdir -p "$dir/src/wasm" && cp "$HERE"/ocaml/*.ml "$dir/src/wasm/"
  (cd "$dir" && dune build src/kind2.bc 2>&1 | grep -E "^Error" -B5 || true)
  [ -f "$dir/_build/default/src/kind2.bc" ] || die "Kind 2 did not build"
  rm -rf "$OUT/kind2.assets"
  # The primitives it reports missing are those of processes and pipes, which
  # the patch leaves out of the paths that run.
  # Effects in CPS: they run in every browser with WebAssembly GC, where the
  # default (JSPI) needs a recent Chrome or Firefox. As fast here; 6 MB not 2.
  wasm_of_ocaml compile --effects=cps "$dir/_build/default/src/kind2.bc" -o "$OUT/kind2.js" 2>&1 \
    | grep -v -E "missing-primitive|Dummy implementations|Missing primitives|caml_unix|kind2_arm" || true
  # Arguments, files, output and exit from the worker
  python3 -I "$HERE/patch-loader.py" "$OUT/kind2.js"
  cp "$HERE/worker.js" "$OUT/worker.js"
}

versions() {
  cat > "$OUT/versions.json" <<EOF
{
  "kind2": "$KIND2_COMMIT",
  "cvc5": "$CVC5_VERSION"
}
EOF
}

ocaml
emsdk
cvc5
kind2
versions
ls -l "$OUT"

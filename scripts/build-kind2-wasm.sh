#!/usr/bin/env bash
#
# Builds Kind 2 for WebAssembly, with cvc5 and Z3 as its solvers, into public/kind2/:
#
#   kind2.js  kind2.bc.wasm.assets/   Kind 2, compiled by wasm_of_ocaml
#   kind2-cvc5.js  .wasm      cvc5, as a library that takes SMT-LIB text (kind2-wasm/cvc5-text.cpp)
#   kind2-z3.js  .wasm        Z3, the same way (kind2-wasm/z3-text.cpp)
#   worker.js                 runs Kind 2 once in a Web Worker (kind2-wasm/worker.js)
#   licenses/                 the licenses of what the .wasm files are made of
#   versions.json             what was built, and a hash of it for the page
#
#   scripts/build-kind2-wasm.sh
#   node scripts/kind2-wasm/run-kind2.cjs public/kind2 --timeout 60 file.lus   # in Node
#
# Kind 2 starts solvers as processes and runs its engines in parallel domains;
# WebAssembly has neither. Its build for WebAssembly (dune --profile wasm,
# src/wasm and src/platform/wasm in Kind 2) calls the solvers of the page, in
# the same worker, and runs its engines as fibers that take turns.
#
# KIND2_REPO and KIND2_COMMIT choose the Kind 2 to build. The default is
# a commit of the main branch of kind2-mc/kind2.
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

KIND2_REPO=${KIND2_REPO:-https://github.com/kind2-mc/kind2.git}
KIND2_COMMIT=${KIND2_COMMIT:-105cefee7a981d0fb5d20841b6ef2ac19f304d1d}
CVC5_VERSION=1.5.0
Z3_VERSION=5.5.0
OCAML_VERSION=5.5.2
WASM_OF_OCAML_VERSION=6.5.0
EMSDK_VERSION=${EMSDK_VERSION:-6.0.3}
SWITCH=kind2-wasm

die() { echo "error: $*" >&2; exit 1; }
step() { echo; echo "=== $*"; }
# sed on a file, which fails if it changes nothing: the source of a new
# version may no longer have what it edits
edit() {
  sed -i.bak "$1" "$2"
  ! cmp -s "$2" "$2.bak" || die "the edit $1 changes nothing in $2"
}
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
  # wasm_of_ocaml needs binaryen; the one of Emscripten will do
  export PATH="$PATH:$EMSDK/upstream/bin"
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
    edit '/if(EMSCRIPTEN_VERSION VERSION_LESS "6.0.8")/,/^  endif()$/d' "$dir/CMakeLists.txt"
    # Native WebAssembly exceptions: those through JavaScript make every call
    # that may throw go through JavaScript, several times slower.
    edit 's/add_check_cxx_flag("-fexceptions")/add_check_cxx_flag("-fwasm-exceptions")/' "$dir/CMakeLists.txt"
    edit 's/ -fexceptions")/ -fwasm-exceptions")/' "$dir/cmake/FindCaDiCaL.cmake"
    edit 's/ -fexceptions")/ -fwasm-exceptions")/' "$dir/cmake/FindPoly.cmake"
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

# Z3's library, built for WebAssembly; then the wrapper that Kind 2 calls.
z3() {
  local dir="$SRC/z3" build="$SRC/z3/build-wasm"
  local version="$Z3_VERSION+$(cat "$HERE"/z3-*.patch | sha1sum | cut -c1-12)"
  if [ "$(cat "$dir/.version" 2>/dev/null)" != "$version" ]; then
    step "Z3 $Z3_VERSION source"
    rm -rf "$dir" && mkdir -p "$dir"
    curl --fail --location --silent --show-error \
      "https://github.com/Z3Prover/z3/archive/refs/tags/z3-$Z3_VERSION.tar.gz" \
      | tar -xz -C "$dir" --strip-components 1
    # z3-polling-timer.patch (Z3 issue 12126): with polling, nonlinear
    # arithmetic never stopped at its timeout, and a timeout inside another
    # one cut the outer one short. z3-eval-no-list.patch (Z3 issue 12127):
    # the library predefined a sort List, even after set-logic, and a
    # program could not declare its own.
    for p in "$HERE"/z3-*.patch; do patch -s -p1 -d "$dir" < "$p"; done
    echo "$version" > "$dir/.version"
  fi
  if [ ! -f "$build/libz3.a" ]; then
    step "Z3 $Z3_VERSION library (takes a while the first time)"
    # No threads: a timeout is a deadline that Z3 polls (Z3_POLLING_TIMER),
    # not a thread of its own. Native WebAssembly exceptions, as for cvc5.
    emcmake cmake -S "$dir" -B "$build" -DCMAKE_BUILD_TYPE=Release \
      -DZ3_SINGLE_THREADED=TRUE -DZ3_POLLING_TIMER=TRUE -DZ3_BUILD_LIBZ3_SHARED=FALSE \
      -DZ3_BUILD_EXECUTABLE=FALSE -DZ3_BUILD_TEST_EXECUTABLES=FALSE \
      -DZ3_ENABLE_EXAMPLE_TARGETS=FALSE -DZ3_BUILD_PYTHON_BINDINGS=FALSE -DZ3_USE_LIB_GMP=FALSE \
      "-DCMAKE_CXX_FLAGS=-fwasm-exceptions $NO_PATHS" "-DCMAKE_C_FLAGS=-fwasm-exceptions $NO_PATHS" \
      >/dev/null
    cmake --build "$build" -j"$(cores)" >/dev/null
  fi
  step "Z3 for Kind 2"
  em++ -O3 -std=c++17 -fwasm-exceptions $NO_PATHS -I "$dir/src/api" -I "$build/src/api" \
    "$HERE/z3-text.cpp" "$build/libz3.a" \
    -sMODULARIZE=1 -sEXPORT_NAME=createZ3 -sENVIRONMENT=web,worker,node \
    -sALLOW_MEMORY_GROWTH=1 -sMAXIMUM_MEMORY=4GB -sINITIAL_MEMORY=64MB -sSTACK_SIZE=16MB \
    -Wl,--stack-first -sEXPORTED_RUNTIME_METHODS=ccall \
    -sEXPORTED_FUNCTIONS=_kind2_z3_new,_kind2_z3_eval,_kind2_z3_delete,_kind2_z3_version \
    -o "$OUT/kind2-z3.js" 2> >(grep -v wasm64 >&2)
}

kind2() {
  local dir="$SRC/kind2" wasm="$SRC/kind2/_build/default/src/wasm"
  if [ "$(git -C "$dir" rev-parse HEAD 2>/dev/null)" != "$KIND2_COMMIT" ]; then
    step "Kind 2 ${KIND2_COMMIT:0:7} source"
    rm -rf "$dir"
    git clone --quiet "$KIND2_REPO" "$dir"
    git -C "$dir" checkout --quiet "$KIND2_COMMIT"
  fi
  step "Kind 2 for WebAssembly"
  # The primitives it reports missing are those of processes and pipes,
  # which are not on the paths that run in WebAssembly
  (cd "$dir" && dune build --profile wasm src/wasm/kind2.bc.wasm.js 2>&1 \
    | grep -v -E "missing-primitive|Dummy implementations|Missing primitives|caml_unix|^ *$" || true)
  [ -f "$wasm/kind2.bc.wasm.js" ] || die "Kind 2 did not build"
  rm -rf "$OUT/kind2.js" "$OUT/kind2.assets" "$OUT/kind2.bc.wasm.assets"
  cp "$wasm/kind2.bc.wasm.js" "$OUT/kind2.js"
  cp -r "$wasm/kind2.bc.wasm.assets" "$OUT/"
  chmod -R u+w "$OUT/kind2.js" "$OUT/kind2.bc.wasm.assets"
  # Arguments, files, output and exit from the worker
  python3 -I "$HERE/patch-loader.py" "$OUT/kind2.js"
  cp "$HERE/worker.js" "$OUT/worker.js"
}

# The licenses of what the .wasm files are made of, which a copy of them
# must come with: public/licenses.html lists them
licenses() {
  step "Licenses"
  local dir="$OUT/licenses" deps="$SRC/cvc5/build-wasm/deps/src"
  local emscripten="$CACHE/emsdk/upstream/emscripten"
  local opam_prefix
  opam_prefix=$(opam var --switch="$SWITCH" prefix)
  rm -rf "$dir"
  # what to copy, then where: a license that is missing stops the build
  local files=(
    "$SRC/kind2/LICENSE.md" kind2/LICENSE.md
    "$SRC/cvc5/COPYING" cvc5/COPYING
    "$SRC/cvc5/licenses/lgpl-3.0.txt" cvc5/lgpl-3.0.txt
    "$SRC/cvc5/licenses/gpl-3.0.txt" cvc5/gpl-3.0.txt
    "$SRC/cvc5/licenses/minisat-LICENSE" cvc5/minisat-LICENSE
    "$deps/CaDiCaL-EP/LICENSE" cadical/LICENSE
    "$deps/SymFPU-EP/LICENSE" symfpu/LICENSE
    "$deps/SymFPU-EP/LICENSE-BSD" symfpu/LICENSE-BSD
    "$deps/Poly-EP/LICENCE" libpoly/LICENCE
    "$deps/GMP-EP/COPYING.LESSERv3" gmp/COPYING.LESSERv3
    "$deps/GMP-EP/COPYINGv3" gmp/COPYINGv3
    "$deps/MPFR-EP/COPYING.LESSER" mpfr/COPYING.LESSER
    "$deps/MPFR-EP/COPYING" mpfr/COPYING
    "$SRC/z3/LICENSE.txt" z3/LICENSE.txt
    "$emscripten/LICENSE" emscripten/LICENSE
    "$emscripten/system/lib/libc/musl/COPYRIGHT" musl/COPYRIGHT
    "$emscripten/system/lib/libcxx/LICENSE.TXT" libcxx/LICENSE.TXT
    "$opam_prefix/doc/ocaml/LICENSE" ocaml/LICENSE
    "$opam_prefix/doc/js_of_ocaml/LICENSE" js_of_ocaml/LICENSE
    "$opam_prefix/doc/wasm_of_ocaml-compiler/LICENSE" wasm_of_ocaml/LICENSE
    "$opam_prefix/doc/yojson/LICENSE.md" yojson/LICENSE.md
    "$opam_prefix/doc/menhirLib/LICENSE" menhirLib/LICENSE
    "$opam_prefix/doc/dune-build-info/LICENSE.md" dune-build-info/LICENSE.md
    "$(ls -d "$opam_prefix"/.opam-switch/sources/num.*/LICENSE | head -1)" num/LICENSE
  )
  local i
  for ((i = 0; i < ${#files[@]}; i += 2)); do
    [ -f "${files[i]}" ] || die "license not found: ${files[i]}"
    mkdir -p "$dir/$(dirname "${files[i + 1]}")"
    cp "${files[i]}" "$dir/${files[i + 1]}"
  done
}

versions() {
  # The build: a hash of the files, which the page puts in their URLs
  local build
  build=$(cd "$OUT" && find . -type f ! -name versions.json | LC_ALL=C sort \
    | xargs sha256sum | sha256sum | cut -c1-16)
  cat > "$OUT/versions.json" <<EOF
{
  "build": "$build",
  "kind2": "$KIND2_COMMIT",
  "cvc5": "$CVC5_VERSION",
  "z3": "$Z3_VERSION"
}
EOF
}

emsdk
ocaml
cvc5
z3
kind2
licenses
versions
ls -l "$OUT"

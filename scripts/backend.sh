#!/usr/bin/env bash
#
# Runs the two servers the web client talks to:
#
#   http://localhost:8080/kindservices/   kind2-webservices: examples, shared programs
#   ws://localhost:3001/lsp               kind2-language-server: checks, simulations
#
#   scripts/backend.sh          # download what is missing, build, run (Ctrl+C stops)
#   scripts/backend.sh setup    # download and build only
#
# Everything is downloaded as a prebuilt release into .backend/ (git-ignored).
# Nothing in the kind2-webservices checkout is modified, except its target/ dir.
#
# Environment variables:
#   KIND2_WEBSERVICES_DIR   checkout of kind2-webservices (default: ../kind2-webservices)
#   KIND2_VERSION           a release such as 3.0.0 (default: latest, the build of the main branch)
#   LSP_VERSION             kind2-language-server release (default: 0.11.0)
#   PORT                    http port (default: 8080)
#   LSP_PORT                language server port (default: 3001)

set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
BACKEND="$ROOT/.backend"
SERVICES_DIR=${KIND2_WEBSERVICES_DIR:-"$ROOT/../kind2-webservices"}
PORT=${PORT:-8080}
LSP_PORT=${LSP_PORT:-3001}
KIND2_VERSION=${KIND2_VERSION:-latest}
# The version that the VS Code extension uses (SERVER_VERSION in vscode-kind2/configure.sh).
LSP_VERSION=${LSP_VERSION:-0.11.0}
Z3_VERSION=5.5.0
TOMCAT_VERSION=9.0.124

die() { echo "error: $*" >&2; exit 1; }

# The web service splits its kind2 command line on whitespace.
case "$BACKEND" in *" "*) die "the path '$BACKEND' must not contain spaces";; esac
[ -f "$SERVICES_DIR/pom.xml" ] || die "kind2-webservices not found at $SERVICES_DIR (set KIND2_WEBSERVICES_DIR)"
for tool in curl tar unzip java mvn node; do
  command -v "$tool" >/dev/null || die "'$tool' is required"
done

case "$(uname -s)-$(uname -m)" in
  Darwin-arm64)  KIND2_OS=macos-12-arm64;  Z3_ASSET=z3-$Z3_VERSION-arm64-osx-13.3.zip ;;
  Darwin-x86_64) KIND2_OS=macos-12-x86_64; Z3_ASSET=z3-$Z3_VERSION-x64-osx-13.3.zip ;;
  Linux-x86_64)  KIND2_OS=linux-x86_64;    Z3_ASSET=z3_solver-$Z3_VERSION.0-py3-none-manylinux_2_27_x86_64.whl ;;
  Linux-aarch64) KIND2_OS=linux-arm64;     Z3_ASSET=z3-$Z3_VERSION-arm64-glibc-2.38.zip ;;
  *) die "unsupported platform: $(uname -s)-$(uname -m)" ;;
esac

download() { echo "downloading $1"; curl --fail --location --silent --show-error -o "$2" "$1"; }

# --- Kind 2 (prebuilt release) ------------------------------------------------
# "latest" is the build of the main branch. The language server needs it: every
# run passes -ijson, and safe mode adds --no_include; Kind 2 v3.0.0 has neither.
KIND2="$BACKEND/kind2/kind2"
if [ ! -x "$KIND2" ]; then
  if [ "$KIND2_VERSION" = latest ]; then
    asset="latest/kind2-$KIND2_OS.tar.gz"
  else
    asset="v$KIND2_VERSION/kind2-v$KIND2_VERSION-$KIND2_OS.tar.gz"
  fi
  rm -rf "$BACKEND/kind2" && mkdir -p "$BACKEND/kind2"
  download "https://github.com/kind2-mc/kind2/releases/download/$asset" "$BACKEND/kind2.tar.gz"
  tar -xzf "$BACKEND/kind2.tar.gz" -C "$BACKEND/kind2"
  rm "$BACKEND/kind2.tar.gz"
  [ -x "$KIND2" ] || die "the Kind 2 archive did not contain a kind2 executable"
fi

# --- Z3 (prebuilt release) ----------------------------------------------------
Z3="$BACKEND/z3/z3"
# Again when Z3_VERSION changes.
if [ ! -x "$Z3" ] || ! "$Z3" --version | grep -q "version $Z3_VERSION "; then
  rm -rf "$BACKEND/z3" "$BACKEND/z3-unpacked" && mkdir -p "$BACKEND/z3" "$BACKEND/z3-unpacked"
  download "https://github.com/Z3Prover/z3/releases/download/z3-$Z3_VERSION/$Z3_ASSET" "$BACKEND/z3.zip"
  unzip -q -o "$BACKEND/z3.zip" -d "$BACKEND/z3-unpacked"
  cp "$(find "$BACKEND/z3-unpacked" -type f -name z3 -path '*/bin/*' | head -n 1)" "$Z3"
  chmod +x "$Z3"
  rm -rf "$BACKEND/z3.zip" "$BACKEND/z3-unpacked"
fi

# --- Kind 2 language server (prebuilt release) --------------------------------
LSP="$BACKEND/kind2-language-server/bin/kind2-language-server"
if [ ! -x "$LSP" ]; then
  rm -rf "$BACKEND/kind2-language-server"
  download "https://github.com/kind2-mc/kind2-language-server/releases/download/$LSP_VERSION/kind2-language-server.zip" "$BACKEND/lsp.zip"
  unzip -q -o "$BACKEND/lsp.zip" -d "$BACKEND"
  rm "$BACKEND/lsp.zip"
  chmod +x "$LSP"
  echo "$LSP_VERSION" > "$BACKEND/kind2-language-server/VERSION"
fi
[ -d "$ROOT/node_modules/ws" ] || die "run 'npm install' first: the language server gateway needs it"

# --- Tomcat 9 (the container used in production) -----------------------------
TOMCAT="$BACKEND/tomcat"
if [ ! -x "$TOMCAT/bin/catalina.sh" ]; then
  rm -rf "$TOMCAT" && mkdir -p "$TOMCAT"
  download "https://archive.apache.org/dist/tomcat/tomcat-9/v$TOMCAT_VERSION/bin/apache-tomcat-$TOMCAT_VERSION.tar.gz" "$BACKEND/tomcat.tar.gz"
  tar -xzf "$BACKEND/tomcat.tar.gz" -C "$TOMCAT" --strip-components 1
  rm "$BACKEND/tomcat.tar.gz"
  rm -rf "$TOMCAT"/webapps/*
fi
# Listen on $PORT only; no shutdown port.
sed -i.bak -E \
  -e "s/<Server port=\"[-0-9]+\"/<Server port=\"-1\"/" \
  -e "s/<Connector port=\"[0-9]+\" protocol=\"HTTP\/1.1\"/<Connector port=\"$PORT\" protocol=\"HTTP\/1.1\"/" \
  "$TOMCAT/conf/server.xml"

# --- kind2-webservices --------------------------------------------------------
WAR="$SERVICES_DIR/target/kindservices.war"
if [ ! -f "$WAR" ] || [ -n "$(find "$SERVICES_DIR/src" "$SERVICES_DIR/pom.xml" -newer "$WAR" -print -quit)" ]; then
  echo "building kind2-webservices"
  mvn --quiet --file "$SERVICES_DIR/pom.xml" package
fi
APP="$TOMCAT/webapps/kindservices"
rm -rf "$APP" && mkdir -p "$APP" "$BACKEND/jobs"
unzip -q -o "$WAR" -d "$APP"

# Local configuration: replaces the server paths baked into the war.
cat > "$APP/WEB-INF/classes/configurations.json" <<EOF
{
  "kindPath": "PATH=$BACKEND/z3:$PATH",
  "jobsDirectory": "$BACKEND/jobs",
  "kindVerifyCommand": "$KIND2 {0}/{1} -xml",
  "kindParseCodeCommand": "$KIND2 {0}/{1} --enable interpreter -xml --smt_solver Z3 --z3_bin $Z3",
  "kindSimulateCommand": "$KIND2 {0}/{1} --enable interpreter --interpreter_input_file {0}/{2} -xml --smt_solver Z3 --z3_bin $Z3",
  "maxThreads": "4",
  "softTimeout": "60",
  "hardTimeout": "90"
}
EOF

echo "kind2:            $("$KIND2" --version 2>&1 | head -n 1)"
echo "z3:               $("$Z3" --version)"
echo "language server:  $(cat "$BACKEND/kind2-language-server/VERSION")"

if [ "${1:-run}" = "setup" ]; then
  echo "setup complete"
  exit 0
fi

# The language server gateway runs beside Tomcat and stops with it.
KIND2_LANGUAGE_SERVER="$LSP" KIND2_PATH="$KIND2" KIND2_Z3_BIN="$Z3" LSP_PORT="$LSP_PORT" \
  node "$ROOT/scripts/lsp-gateway.mjs" &
GATEWAY=$!
trap 'kill "$GATEWAY" 2>/dev/null' EXIT

echo "web service: http://localhost:$PORT/kindservices/"
"$TOMCAT/bin/catalina.sh" run

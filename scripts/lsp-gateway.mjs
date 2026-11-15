#!/usr/bin/env node
/*
 * Development gateway between the browser and the Kind 2 language server.
 *
 *   browser  <-- WebSocket, one JSON-RPC message each -->  this gateway
 *   gateway  <-- TCP, Content-Length framed LSP -------->  kind2-language-server
 *
 * It does what `src/web/kind2-gateway.cjs` of kind2-language-server does in
 * production, with one difference: no safe mode, so Kind 2 runs directly
 * instead of in a Docker container. Use it on your own machine only.
 *
 * Started by `scripts/backend.sh`. Environment variables:
 *
 *   KIND2_LANGUAGE_SERVER   path of bin/kind2-language-server       (required)
 *   KIND2_PATH              path of the kind2 executable            (required)
 *   KIND2_Z3_BIN            path of the z3 executable               (required)
 *   LSP_PORT                port to listen on                       (default: 3001)
 *   KIND2_ALLOWED_ORIGINS   pages that may connect, comma separated
 *                           (default: http://localhost:4200,http://127.0.0.1:4200)
 */
import { spawn } from 'node:child_process';
import net from 'node:net';
import process from 'node:process';

import { WebSocketServer } from 'ws';

const required = (name) => {
  const value = process.env[name];
  if (!value) {
    console.error(`lsp-gateway: ${name} is not set`);
    process.exit(1);
  }
  return value;
};

const SERVER = required('KIND2_LANGUAGE_SERVER');
/** What the server asks the client for when safe mode is off. */
const LOCAL_PATHS = {
  'kind2/getDefaultKind2Path': required('KIND2_PATH'),
  'kind2/getDefaultZ3Path': required('KIND2_Z3_BIN'),
};
const PORT = Number(process.env.LSP_PORT ?? 3001);
const ORIGINS = (process.env.KIND2_ALLOWED_ORIGINS ?? 'http://localhost:4200,http://127.0.0.1:4200')
  .split(',')
  .map((origin) => origin.trim());

const frame = (json) => {
  const body = Buffer.from(json, 'utf8');
  return Buffer.concat([Buffer.from(`Content-Length: ${body.length}\r\n\r\n`, 'ascii'), body]);
};

/** Splits a stream of framed messages; returns the bytes of the unfinished one. */
function unframe(buffer, onMessage) {
  for (;;) {
    const headerEnd = buffer.indexOf('\r\n\r\n');
    if (headerEnd < 0) {
      return buffer;
    }
    const length = /Content-Length:\s*(\d+)/i.exec(buffer.subarray(0, headerEnd).toString('ascii'));
    if (!length) {
      throw new Error('message without Content-Length');
    }
    const end = headerEnd + 4 + Number(length[1]);
    if (buffer.length < end) {
      return buffer;
    }
    onMessage(buffer.subarray(headerEnd + 4, end).toString('utf8'));
    buffer = buffer.subarray(end);
  }
}

const gateway = new WebSocketServer({
  host: '127.0.0.1',
  port: PORT,
  path: '/lsp',
  verifyClient: ({ origin }) => ORIGINS.includes('*') || ORIGINS.includes(origin),
});

gateway.on('listening', () => {
  console.log(
    `language server gateway: ws://localhost:${PORT}/lsp (pages allowed: ${ORIGINS.join(', ')})`,
  );
});

gateway.on('connection', (browser) => {
  let server;
  let java;
  const waiting = [];

  // One language server per page, connected back to us on a private port.
  const listener = net.createServer((socket) => {
    java = socket;
    let pending = Buffer.alloc(0);
    java.on('data', (chunk) => {
      pending = unframe(Buffer.concat([pending, chunk]), (json) => {
        const message = JSON.parse(json);
        if (message.method in LOCAL_PATHS && message.id !== undefined) {
          // The browser cannot know where Kind 2 is: answer for it.
          java.write(
            frame(
              JSON.stringify({
                jsonrpc: '2.0',
                id: message.id,
                result: LOCAL_PATHS[message.method],
              }),
            ),
          );
        } else if (browser.readyState === browser.OPEN) {
          browser.send(json);
        }
      });
    });
    java.on('error', () => browser.close(1011, 'language server connection failed'));
    java.on('close', () => browser.close(1011, 'language server disconnected'));
    waiting.splice(0).forEach((json) => java.write(frame(json)));
  });

  listener.listen(0, '127.0.0.1', () => {
    server = spawn(SERVER, [String(listener.address().port)], {
      stdio: ['ignore', 'ignore', 'inherit'],
    });
    server.on('error', (error) => {
      console.error('lsp-gateway: could not start the language server:', error.message);
      browser.close(1011, 'could not start the language server');
    });
    server.on('exit', () => {
      listener.close();
      browser.close(1011, 'language server exited');
    });
  });

  browser.on('message', (data) => {
    const json = data.toString('utf8');
    if (java) {
      java.write(frame(json));
    } else {
      waiting.push(json);
    }
  });

  browser.on('close', () => {
    java?.destroy();
    listener.close();
    server?.kill();
  });
});

gateway.on('error', (error) => {
  console.error('lsp-gateway:', error.message);
  process.exit(1);
});

/**
 * JSON-RPC 2.0 over a WebSocket, one message per frame: what the Kind 2
 * language server gateway speaks.
 *
 *   const rpc = new JsonRpc(await openSocket('wss://host/app/lsp'));
 *   const result = await rpc.request('initialize', { ... });
 */

/** Code of the error a server answers with when a request was cancelled. */
export const REQUEST_CANCELLED = -32800;
/** Code used here when the connection closes before the answer arrives. */
export const CONNECTION_CLOSED = -1;

export class RpcError extends Error {
  constructor(
    message: string,
    readonly code: number,
  ) {
    super(message);
    this.name = 'RpcError';
  }
}

/** The part of a WebSocket that is used here, so that tests can fake it. */
export interface RpcSocket {
  send(data: string): void;
  close(): void;
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
  addEventListener(type: 'close', listener: () => void): void;
}

interface Message {
  jsonrpc: '2.0';
  id?: number | string | null;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: { code: number; message: string };
}

export class JsonRpc {
  private nextId = 1;
  private closed = false;
  private readonly pending = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (error: RpcError) => void }
  >();
  private readonly notifications = new Map<string, (params: never) => void>();
  private readonly requests = new Map<string, (params: never) => unknown>();

  /** Called once, when the connection is lost or closed. */
  onClose: () => void = () => undefined;

  constructor(private readonly socket: RpcSocket) {
    socket.addEventListener('message', (event) => this.receive(String(event.data)));
    socket.addEventListener('close', () => this.handleClose());
  }

  /**
   * Sends a request and waits for its answer. Aborting `signal` asks the
   * server to cancel; the promise then rejects with code REQUEST_CANCELLED.
   */
  request<T>(method: string, params?: unknown, signal?: AbortSignal): Promise<T> {
    if (this.closed) {
      return Promise.reject(new RpcError('Not connected to the Kind 2 server.', CONNECTION_CLOSED));
    }
    const id = this.nextId++;
    const answer = new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (value: unknown) => void, reject });
    });
    this.send({ jsonrpc: '2.0', id, method, params });
    signal?.addEventListener('abort', () => {
      if (this.pending.has(id)) {
        this.notify('$/cancelRequest', { id });
      }
    });
    return answer;
  }

  notify(method: string, params?: unknown): void {
    if (!this.closed) {
      this.send({ jsonrpc: '2.0', method, params });
    }
  }

  /** Handles a notification sent by the server. */
  onNotification<P>(method: string, handler: (params: P) => void): void {
    this.notifications.set(method, handler as (params: never) => void);
  }

  /** Answers a request sent by the server with what `handler` returns. */
  onRequest<P>(method: string, handler: (params: P) => unknown): void {
    this.requests.set(method, handler as (params: never) => unknown);
  }

  close(): void {
    this.socket.close();
    this.handleClose();
  }

  private send(message: Message): void {
    this.socket.send(JSON.stringify(message));
  }

  private receive(data: string): void {
    let message: Message;
    try {
      message = JSON.parse(data) as Message;
    } catch {
      return;
    }
    if (message.method !== undefined && message.id !== undefined && message.id !== null) {
      void this.answer(message.id, message.method, message.params);
    } else if (message.method !== undefined) {
      this.notifications.get(message.method)?.(message.params as never);
    } else if (typeof message.id === 'number') {
      const waiting = this.pending.get(message.id);
      this.pending.delete(message.id);
      if (message.error) {
        waiting?.reject(new RpcError(message.error.message, message.error.code));
      } else {
        waiting?.resolve(message.result);
      }
    }
  }

  private async answer(id: number | string, method: string, params: unknown): Promise<void> {
    const handler = this.requests.get(method);
    if (!handler) {
      this.send({
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Unhandled method ${method}` },
      });
      return;
    }
    try {
      const result = await handler(params as never);
      this.send({ jsonrpc: '2.0', id, result: result ?? null });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.send({ jsonrpc: '2.0', id, error: { code: -32603, message } });
    }
  }

  private handleClose(): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    for (const waiting of this.pending.values()) {
      waiting.reject(
        new RpcError('The connection to the Kind 2 server was lost.', CONNECTION_CLOSED),
      );
    }
    this.pending.clear();
    this.onClose();
  }
}

/** Opens a WebSocket, or rejects with a message fit for display. */
export function openSocket(url: string, timeoutMs = 15_000): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    const fail = () => {
      clearTimeout(timer);
      socket.onopen = socket.onerror = socket.onclose = null;
      socket.close();
      reject(new Error(`Could not connect to the Kind 2 server at ${url}`));
    };
    const timer = setTimeout(fail, timeoutMs);
    socket.onerror = fail;
    socket.onclose = fail;
    socket.onopen = () => {
      clearTimeout(timer);
      socket.onopen = socket.onerror = socket.onclose = null;
      resolve(socket);
    };
  });
}

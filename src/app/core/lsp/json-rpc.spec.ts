import { JsonRpc, REQUEST_CANCELLED, RpcError, RpcSocket } from './json-rpc';

/** A socket whose other end is the test. */
class FakeSocket implements RpcSocket {
  readonly sent: Record<string, unknown>[] = [];
  private listeners: Record<string, ((event: { data: unknown }) => void)[]> = {};

  send(data: string): void {
    this.sent.push(JSON.parse(data));
  }
  close(): void {
    this.emit('close');
  }
  addEventListener(type: string, listener: (event: { data: unknown }) => void): void {
    (this.listeners[type] ??= []).push(listener);
  }
  /** Delivers a message from the server. */
  receive(message: unknown): void {
    this.emit('message', JSON.stringify(message));
  }
  private emit(type: string, data?: unknown): void {
    for (const listener of this.listeners[type] ?? []) {
      listener({ data });
    }
  }
}

describe('JsonRpc', () => {
  let socket: FakeSocket;
  let rpc: JsonRpc;

  beforeEach(() => {
    socket = new FakeSocket();
    rpc = new JsonRpc(socket);
  });

  it('matches answers to requests', async () => {
    const first = rpc.request<string>('kind2/interpret', ['uri', 'main', '[]']);
    const second = rpc.request<string[]>('kind2/getComponents', ['uri']);
    expect(socket.sent[0]).toEqual({
      jsonrpc: '2.0',
      id: 1,
      method: 'kind2/interpret',
      params: ['uri', 'main', '[]'],
    });
    socket.receive({ jsonrpc: '2.0', id: 2, result: ['{}'] });
    socket.receive({ jsonrpc: '2.0', id: 1, result: 'trace' });
    expect(await first).toBe('trace');
    expect(await second).toEqual(['{}']);
  });

  it('rejects with the error of the server', async () => {
    const answer = rpc
      .request('kind2/check', ['uri', 'top', 'nodeDecl'])
      .catch((error: unknown) => error);
    socket.receive({ jsonrpc: '2.0', id: 1, error: { code: -32603, message: 'Kind 2 failed' } });
    const error = (await answer) as RpcError;
    expect(error).toBeInstanceOf(RpcError);
    expect(error.message).toBe('Kind 2 failed');
    expect(error.code).toBe(-32603);
  });

  it('asks the server to cancel a request that is aborted', async () => {
    const controller = new AbortController();
    const answer = rpc
      .request('kind2/check', [], controller.signal)
      .catch((error: unknown) => error);
    controller.abort();
    expect(socket.sent[1]).toEqual({
      jsonrpc: '2.0',
      method: '$/cancelRequest',
      params: { id: 1 },
    });
    socket.receive({
      jsonrpc: '2.0',
      id: 1,
      error: { code: REQUEST_CANCELLED, message: 'cancelled' },
    });
    expect(((await answer) as RpcError).code).toBe(REQUEST_CANCELLED);
  });

  it('delivers notifications', () => {
    const seen: unknown[] = [];
    rpc.onNotification('kind2/updateComponents', (uri) => seen.push(uri));
    socket.receive({ jsonrpc: '2.0', method: 'kind2/updateComponents', params: 'uri' });
    socket.receive({ jsonrpc: '2.0', method: 'unknown/notification', params: 1 });
    expect(seen).toEqual(['uri']);
  });

  it('answers the requests of the server', async () => {
    rpc.onRequest('workspace/configuration', (params: { items: unknown[] }) =>
      params.items.map(() => ({ timeout: 5 })),
    );
    socket.receive({
      jsonrpc: '2.0',
      id: 'a',
      method: 'workspace/configuration',
      params: { items: [{}] },
    });
    socket.receive({ jsonrpc: '2.0', id: 'b', method: 'not/handled' });
    await Promise.resolve();
    expect(socket.sent).toContainEqual({ jsonrpc: '2.0', id: 'a', result: [{ timeout: 5 }] });
    expect(socket.sent).toContainEqual(
      expect.objectContaining({ id: 'b', error: expect.objectContaining({ code: -32601 }) }),
    );
  });

  it('fails the pending requests when the connection closes', async () => {
    const closed = vi.fn();
    rpc.onClose = closed;
    const answer = rpc.request('kind2/check', []).catch((error: unknown) => error);
    socket.close();
    expect(((await answer) as RpcError).message).toContain('lost');
    expect(closed).toHaveBeenCalledOnce();
    await expect(rpc.request('anything')).rejects.toThrow('Not connected');
  });
});

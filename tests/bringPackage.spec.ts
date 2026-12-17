import { itemNameParam, itemIdParam, batchItemSchema, itemNamesArrayParam } from '../src/schemaShared';
import { BringClient } from '../src/bringClient';

it('constructs the real bring-shopping client without making a network request', () => {
  expect(new BringClient('test@example.com', 'test')).toBeInstanceOf(BringClient);
});

describe('Bring SDK integration with simulated HTTP responses', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });
  const uuid = '11111111-2222-4333-8444-555555555555';

  it('rejects whitespace-only inputs without changing exact names', () => {
    for (const schema of [itemIdParam.itemId, itemNameParam.itemName, batchItemSchema.shape.itemName]) {
      expect(schema.safeParse('  ').success).toBe(false);
      expect(schema.parse(' A ')).toBe(' A ');
    }
    expect(itemNamesArrayParam.itemNames.safeParse(['A', '  ']).success).toBe(false);
  });
  it('rejects a response for a different list', async () => {
    jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce(session())
      .mockResolvedValueOnce(Response.json({ uuid: 'other', purchase: [], recently: [] }));
    await expect(new BringClient('test@example.com', 'dummy').getItems(uuid)).rejects.toThrow('list UUID');
  });
  it.each([false, { errors: ['rejected'] }, { status: 'ERROR' }])(
    'rejects negative write acknowledgments %j',
    async (body) => {
      jest.spyOn(global, 'fetch').mockResolvedValueOnce(session()).mockResolvedValueOnce(Response.json(body));
      await expect(new BringClient('test@example.com', 'dummy').removeItem(uuid, 'A')).rejects.toThrow('rejected');
    },
  );
  it.each(['60', new Date(Date.now() + 120000).toUTCString()])(
    'avoids early retries for Retry-After %s',
    async (value) => {
      const http = jest
        .spyOn(global, 'fetch')
        .mockResolvedValueOnce(session())
        .mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'Retry-After': value } }));
      await expect(new BringClient('test@example.com', 'dummy').loadLists()).rejects.toThrow('Retry after');
      expect(http).toHaveBeenCalledTimes(2);
    },
  );
  function session() {
    const payload = Buffer.from(JSON.stringify({ exp: Date.now() / 1000 + 3600 })).toString('base64url');
    return Response.json({ uuid, access_token: 'test.' + payload + '.test' });
  }

  it.each(['save', 'delete', 'image'])(
    'rejects an error inside a successful HTTP response for %s',
    async (operation) => {
      const http = jest
        .spyOn(global, 'fetch')
        .mockRejectedValue(new Error('Unexpected request'))
        .mockResolvedValueOnce(session())
        .mockResolvedValueOnce(Response.json({ error: 'Rejected', status: 403 }));
      const client = new BringClient('test@example.com', 'dummy');
      const pending =
        operation === 'image'
          ? client.removeItemImage(uuid)
          : operation === 'save'
            ? client.saveItem(uuid, 'A', '')
            : client.removeItem(uuid, 'A');
      await expect(pending).rejects.toThrow('Access denied');
      expect(http).toHaveBeenCalledTimes(2);
    },
  );
  it('stops a batch when an application error has no status', async () => {
    const http = jest
      .spyOn(global, 'fetch')
      .mockRejectedValue(new Error('Unexpected request'))
      .mockResolvedValueOnce(session())
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(Response.json({ success: false }));
    const client = new BringClient('test@example.com', 'dummy');
    expect(await client.deleteMultipleItemsFromList(uuid, ['A', 'B', 'C'])).toMatchObject({
      completed: ['A'],
      failed: { itemName: 'B' },
      unprocessed: ['C'],
    });
    expect(http).toHaveBeenCalledTimes(3);
  });
  it('retries a plain-text 503 once before reading JSON', async () => {
    const http = jest
      .spyOn(global, 'fetch')
      .mockRejectedValue(new Error('Unexpected request'))
      .mockResolvedValueOnce(session())
      .mockResolvedValueOnce(new Response('Unavailable', { status: 503 }))
      .mockResolvedValueOnce(Response.json({ lists: [] }));
    const client = new BringClient('test@example.com', 'dummy');
    await expect(client.loadLists()).resolves.toEqual({ lists: [] });
    expect(http).toHaveBeenCalledTimes(3);
  });
  it('preserves a settings failure without a JSON error field', async () => {
    const http = jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce(session())
      .mockImplementation(async () => Response.json({ message: 'Unavailable' }, { status: 503 }));
    const client = new BringClient('test@example.com', 'dummy');
    await expect(client.getUserSettings()).rejects.toThrow('503');
    expect(http).toHaveBeenCalledTimes(3);
  });
  it('checks a rejected image deletion even with the real library', async () => {
    const http = jest
      .spyOn(global, 'fetch')
      .mockRejectedValue(new Error('Unexpected call'))
      .mockResolvedValueOnce(session())
      .mockResolvedValueOnce(new Response('denied', { status: 403 }));
    const client = new BringClient('test@example.com', 'dummy');
    await expect(client.removeItemImage(uuid)).rejects.toThrow('Access denied');
    expect(http).toHaveBeenLastCalledWith(
      expect.stringContaining('/' + uuid + '/image'),
      expect.objectContaining({
        method: 'DELETE',
        headers: expect.objectContaining({ Authorization: expect.stringMatching(/^Bearer test/) }),
      }),
    );
    expect(http).toHaveBeenCalledTimes(2);
  });
  it('handles a read timeout and reuses the current session on the next call', async () => {
    jest.useFakeTimers();
    try {
      const http = jest
        .spyOn(global, 'fetch')
        .mockRejectedValue(new Error('Unexpected call'))
        .mockResolvedValueOnce(session())
        .mockImplementationOnce(() => new Promise(() => {}))
        .mockResolvedValueOnce(Response.json({ lists: [] }));
      const client = new BringClient('test@example.com', 'dummy');
      const pending = client.loadLists().catch((error: unknown) => error);
      await jest.advanceTimersByTimeAsync(15001);
      expect(await pending).toEqual(new Error('Bring! request timed out.'));
      await expect(client.loadLists()).resolves.toEqual({ lists: [] });
      expect(http).toHaveBeenCalledTimes(3);
    } finally {
      jest.useRealTimers();
    }
  });
  it('reports an uncertain outcome on an aborted write and never resends it', async () => {
    const controller = new AbortController();
    jest.spyOn(AbortSignal, 'timeout').mockReturnValue(controller.signal);
    const http = jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce(session())
      .mockImplementation(async (_url, init) => {
        controller.abort();
        init?.signal?.throwIfAborted();
        return new Response(null, { status: 204 });
      });
    const client = new BringClient('test@example.com', 'dummy');
    await expect(client.saveItem(uuid, 'Tea', '')).rejects.toThrow('timed out. Outcome unknown');
    expect(http).toHaveBeenCalledTimes(2);
  });
});

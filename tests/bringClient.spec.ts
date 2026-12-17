import { BringClient } from '../src/bringClient';

const mockLogin = jest.fn();
const mockGetItems = jest.fn();
const mockSaveItem = jest.fn();
const mockRemoveItem = jest.fn();
const mockLoadTranslations = jest.fn();
const mockLoadCatalog = jest.fn();

jest.mock('bring-shopping', () => {
  const token = JSON.stringify({
    exp: Date.now() / 1000 + 3600,
  });
  const base64Url = Buffer.from(token).toString('base64');
  return {
    BringError: jest.requireActual('bring-shopping').BringError,
    BringApi: jest.fn().mockImplementation(() => ({
      login: mockLogin,
      headers: {},
      saveItem: mockSaveItem,
      removeItem: mockRemoveItem,

      bearerToken: `a.${base64Url}.a`,
    })),
  };
});

let sentBodies: string[] = [];

describe('BringClient functionality', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.BRING_EMAIL = 'test@example.com';
    process.env.BRING_PASSWORD = 'pw';
    // saveItem/removeItem/moveToRecentList now build their own escaped form
    // body instead of delegating to bring-shopping, so the suite has to stub
    // fetch. Without this these tests reach api.getbring.com for real and fail
    // with a 401.
    sentBodies = [];
    global.fetch = jest.fn().mockImplementation(async (url: string, init: { body?: string; method?: string }) => {
      if (!init.method) {
        if (url.includes('articles.'))
          return Response.json((await mockLoadTranslations(url.split('articles.')[1].slice(0, -5))) ?? {});
        if (url.includes('catalog.'))
          return Response.json((await mockLoadCatalog(url.split('catalog.')[1].slice(0, -5))) ?? {});
        const result = await mockGetItems(url.split('/').pop());
        return result instanceof Response ? result : Response.json(result);
      }
      sentBodies.push(String(init?.body ?? ''));
      return Promise.resolve({ ok: true, status: 204, text: () => Promise.resolve('') });
    }) as unknown as typeof fetch;
  });

  function failure(status: number) {
    return new Response('unavailable', { status });
  }
  test('refreshes an expired session once for reads', async () => {
    mockGetItems
      .mockResolvedValueOnce(failure(401))
      .mockResolvedValueOnce({ uuid: 'list1', purchase: [], recently: [] });
    await new BringClient().getItems('list1');
    expect(mockLogin).toHaveBeenCalledTimes(2);
    expect(mockGetItems).toHaveBeenCalledTimes(2);
  });
  test('stops after one unauthorized write retry', async () => {
    jest
      .mocked(fetch)
      .mockResolvedValueOnce(new Response('', { status: 401 }))
      .mockResolvedValueOnce(new Response('', { status: 401 }));
    await expect(new BringClient().saveItem('list1', 'Milk', '1')).rejects.toThrow('Authentication failed');
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(mockLogin).toHaveBeenCalledTimes(2);
  });
  test.each([
    [403, 'Access denied'],
    [404, 'not found'],
  ] as const)('handles %i without replaying', async (status, message) => {
    mockGetItems.mockResolvedValueOnce(failure(status));
    await expect(new BringClient().getItems('list1')).rejects.toThrow(message);
    expect(mockGetItems).toHaveBeenCalledTimes(1);
  });
  test('getItems adds itemId to purchase and recently items', async () => {
    const response = {
      uuid: 'list1',
      purchase: [{ name: 'Milk', specification: '1L' }],
      recently: [{ name: 'Bread', specification: 'Whole' }],
    };
    mockGetItems.mockResolvedValue(response);
    const bc = new BringClient();

    const result = await bc.getItems('list1');

    expect(mockLogin).toHaveBeenCalledTimes(1);
    expect(mockGetItems).toHaveBeenCalledWith('list1');
    expect(result.purchase[0]).toEqual({ name: 'Milk', specification: '1L', itemId: 'Milk' });
    expect(result.recently[0]).toEqual({ name: 'Bread', specification: 'Whole', itemId: 'Bread' });
  });

  test('saveItem forwards empty specification string when undefined', async () => {
    const bc = new BringClient();

    await bc.saveItem('listA', 'Eggs', undefined);

    expect(mockLogin).toHaveBeenCalledTimes(1);
    const body = new URLSearchParams(sentBodies[0]);
    expect(body.get('purchase')).toBe('Eggs');
    expect(body.get('specification')).toBe('');
  });

  test('saveItemBatch saves each item individually', async () => {
    const bc = new BringClient();

    await bc.saveItemBatch('listB', [{ itemName: 'A', specification: '1' }, { itemName: 'B' }]);

    expect(sentBodies).toHaveLength(2);
    const first = new URLSearchParams(sentBodies[0]);
    const second = new URLSearchParams(sentBodies[1]);
    expect(first.get('purchase')).toBe('A');
    expect(first.get('specification')).toBe('1');
    expect(second.get('purchase')).toBe('B');
    expect(second.get('specification')).toBe('');
  });

  test('deleteMultipleItemsFromList removes each item', async () => {
    const bc = new BringClient();

    await bc.deleteMultipleItemsFromList('listC', ['x', 'y']);

    expect(sentBodies).toHaveLength(2);
    expect(new URLSearchParams(sentBodies[0]).get('remove')).toBe('x');
    expect(new URLSearchParams(sentBodies[1]).get('remove')).toBe('y');
  });

  test('loadTranslations defaults to en-US when no locale is provided', async () => {
    mockLoadTranslations.mockResolvedValue('ok');
    const bc = new BringClient();

    await bc.loadTranslations();

    expect(mockLoadTranslations).toHaveBeenCalledWith('en-US');
  });

  test('loadCatalog passes locale through', async () => {
    mockLoadCatalog.mockResolvedValue('catalog');
    const bc = new BringClient();

    await bc.loadCatalog('de-DE');

    expect(mockLoadCatalog).toHaveBeenCalledWith('de-DE');
  });

  const uuid = '11111111-2222-4333-8444-555555555555';
  test('sends form-encoded image data and reads the returned URL', async () => {
    jest.mocked(fetch).mockResolvedValueOnce(Response.json({ imageUrl: 'https://example.test/image.jpg' }));
    expect(await new BringClient().saveItemImage(uuid, 'a+b=')).toEqual({ imageUrl: 'https://example.test/image.jpg' });
    expect(fetch).toHaveBeenCalledWith(
      expect.stringContaining('/' + uuid + '/image'),
      expect.objectContaining({ method: 'PUT', body: 'imageData=a%2Bb%3D', signal: expect.any(AbortSignal) }),
    );
  });
  test('accepts empty 204 image responses', async () => {
    const client = new BringClient();
    await expect(client.saveItemImage(uuid, 'AAAA')).resolves.toEqual({});
    await expect(client.removeItemImage(uuid)).resolves.toBe('');
    expect(fetch).toHaveBeenLastCalledWith(
      expect.stringContaining('/' + uuid + '/image'),
      expect.objectContaining({ method: 'DELETE' }),
    );
  });
  test('rejects item names before sending image requests', async () => {
    await expect(new BringClient().removeItemImage('Milk')).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
  });
  test.each([403, 429, 503])('does not report success or repeat rejected image writes (%i)', async (status) => {
    jest.mocked(fetch).mockImplementation(async () => new Response('private response', { status }));
    const client = new BringClient();
    await expect(client.removeItemImage(uuid)).rejects.toThrow('(' + status + ')');
    await expect(client.saveItemImage(uuid, 'AAAA')).rejects.toThrow('(' + status + ')');
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  test('shares simultaneous logins and refreshes a one-hour token just before expiry', async () => {
    const client = new BringClient();
    const clock = jest.spyOn(Date, 'now');
    try {
      await Promise.all([client.loadCatalog('de-DE'), client.loadCatalog('en-US'), client.loadCatalog('fr-FR')]);
      const now = Date.now();
      clock.mockReturnValue(now + 3500000);
      await client.loadCatalog('en-US');
      expect(mockLogin).toHaveBeenCalledTimes(1);
      clock.mockReturnValue(now + 3550000);
      await client.loadCatalog('en-US');
      expect(mockLogin).toHaveBeenCalledTimes(2);
    } finally {
      clock.mockRestore();
    }
  });
  test('does not repeat an ambiguous write after a lost connection', async () => {
    jest.mocked(fetch).mockRejectedValueOnce(new Error('connection reset'));
    await expect(new BringClient().removeItem(uuid, 'A')).rejects.toThrow('Outcome unknown');
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  test('two simultaneous 401s share a refresh', async () => {
    mockGetItems
      .mockResolvedValueOnce(failure(401))
      .mockResolvedValueOnce(failure(401))
      .mockResolvedValue({ uuid, purchase: [], recently: [] });
    const client = new BringClient();
    await Promise.all([client.getItems(uuid), client.getItems(uuid)]);
    expect(mockLogin).toHaveBeenCalledTimes(2);
    expect(mockGetItems).toHaveBeenCalledTimes(4);
  });
  test.each([429, 502, 503, 504])('limits transient read retries to one for %i', async (status) => {
    jest.useFakeTimers();
    try {
      mockGetItems.mockResolvedValueOnce(failure(status)).mockResolvedValueOnce(failure(status));
      const pending = new BringClient().getItems(uuid).catch((error: unknown) => error);
      await jest.advanceTimersByTimeAsync(499);
      expect(mockGetItems).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(2000);
      expect(await pending).toEqual(expect.objectContaining({ message: expect.stringContaining('(' + status + ')') }));
      expect(mockGetItems).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
  });
  test('does not wait forever for a hung login and allows a new attempt', async () => {
    jest.useFakeTimers();
    try {
      mockLogin.mockImplementationOnce(() => new Promise(() => {}));
      const client = new BringClient();
      const pending = client.loadCatalog('en-US').catch((error: unknown) => error);
      await jest.advanceTimersByTimeAsync(15001);
      expect(await pending).toEqual(expect.objectContaining({ message: expect.stringContaining('timed out') }));
      await client.loadCatalog('en-US');
      expect(mockLogin).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
  });
  test.each(['save', 'delete'])('returns partial results after a failed %s', async (mode) => {
    jest
      .mocked(fetch)
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response(null, { status: 503 }));
    const client = new BringClient();
    const names = ['A', 'B', 'C'];
    const result =
      mode === 'save'
        ? await client.saveItemBatch(
            uuid,
            names.map((itemName) => ({ itemName })),
          )
        : await client.deleteMultipleItemsFromList(uuid, names);
    expect(result).toMatchObject({
      completed: mode === 'save' ? [{ itemName: 'A' }] : ['A'],
      failed: { itemName: 'B' },
      unprocessed: ['C'],
    });
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

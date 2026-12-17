import { BringError } from 'bring-shopping';
import { BringClient } from '../src/bringClient';

const mockLogin = jest.fn();
const mockGetItems = jest.fn();
const mockSaveItem = jest.fn();
const mockRemoveItem = jest.fn();
const mockLoadTranslations = jest.fn();
const mockLoadCatalog = jest.fn();
const mockSaveItemImage = jest.fn();
const mockRemoveItemImage = jest.fn();

jest.mock('bring-shopping', () => {
  const token = JSON.stringify({
    exp: Date.now() / 1000 + 20000,
  });
  const base64Url = Buffer.from(token).toString('base64');
  return {
    BringError: jest.requireActual('bring-shopping').BringError,
    BringApi: jest.fn().mockImplementation(() => ({
      login: mockLogin,
      getItems: mockGetItems,
      saveItem: mockSaveItem,
      removeItem: mockRemoveItem,
      loadTranslations: mockLoadTranslations,
      loadCatalog: mockLoadCatalog,
      saveItemImage: mockSaveItemImage,
      removeItemImage: mockRemoveItemImage,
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
    global.fetch = jest.fn().mockImplementation((_url: string, init: { body?: string }) => {
      sentBodies.push(String(init?.body ?? ''));
      return Promise.resolve({ ok: true, status: 204, text: () => Promise.resolve('') });
    }) as unknown as typeof fetch;
  });

  function failure(status: number) {
    return new BringError({ status, error: 'internal details', path: '', timestamp: '' });
  }
  test('refreshes an expired session once for reads', async () => {
    mockGetItems.mockRejectedValueOnce(failure(401)).mockResolvedValueOnce({ purchase: [], recently: [] });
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
    [429, 'Wait before retrying'],
    [503, 'temporarily unavailable'],
  ] as const)('handles %i without replaying', async (status, message) => {
    mockGetItems.mockRejectedValueOnce(failure(status));
    await expect(new BringClient().getItems('list1')).rejects.toThrow(message);
    expect(mockGetItems).toHaveBeenCalledTimes(1);
  });
  test('getItems adds itemId to purchase and recently items', async () => {
    const response = {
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

  test('saveItemImage sends base64 image data with the dependency signature', async () => {
    mockSaveItemImage.mockResolvedValue({ imageUrl: 'https://example.test/image.jpg' });
    const bc = new BringClient();

    await bc.saveItemImage('item-uuid', 'aW1hZ2U=');

    expect(mockSaveItemImage).toHaveBeenCalledWith('item-uuid', { imageData: 'aW1hZ2U=' });
  });

  test('removeItemImage sends only the item UUID', async () => {
    mockRemoveItemImage.mockResolvedValue('');
    const bc = new BringClient();

    await bc.removeItemImage('item-uuid');

    expect(mockRemoveItemImage).toHaveBeenCalledWith('item-uuid');
  });
});

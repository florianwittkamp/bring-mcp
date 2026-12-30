import {
  getTool,
  loadServer,
  mockDeleteMultipleItemsFromList,
  mockGetItems,
  mockGetItemsDetails,
  mockMoveToRecentList,
  mockRemoveItem,
  mockSaveItem,
  mockSaveItemBatch,
  mockTools,
} from './helpers';

describe('item tools', () => {
  let consoleErrorSpy: jest.SpyInstance;

  beforeEach(async () => {
    consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    jest.clearAllMocks();
    mockTools.clear();
    await loadServer();
  });

  afterEach(() => consoleErrorSpy.mockRestore());

  const listUuid = 'list-1';
  const recent = [{ name: 'Bread', itemId: 'Bread', specification: '1' }];
  function setupItems() {
    mockGetItems.mockResolvedValue({
      uuid: listUuid,
      status: 'SHARED',
      purchase: ['Milk', 'Eggs', 'Rice'].map((name) => ({ name, itemId: name, specification: '' })),
      recently: recent,
    });
  }

  it('updates only pending items and permits clearing a quantity', async () => {
    setupItems();
    const update = getTool('updateItem')!.callback;
    for (const specification of ['2 L', '']) {
      await update({ listUuid, itemName: 'Milk', specification });
      expect(mockSaveItem).toHaveBeenLastCalledWith(listUuid, 'Milk', specification);
    }
    expect((await update({ listUuid, itemName: 'Bread', specification: '2' })).isError).toBe(true);
    expect(mockSaveItem).toHaveBeenCalledTimes(2);
  });

  it('returns only recent items', async () => {
    setupItems();
    const tool = getTool('getShoppingHistory')!;
    expect(tool.annotations.readOnlyHint).toBe(true);
    expect((await tool.callback({ listUuid })).structuredContent).toEqual({ uuid: listUuid, recently: recent });
  });

  it('checks off each pending name once', async () => {
    setupItems();
    const result = await getTool('markMultipleItemsAsPurchased')!.callback({
      listUuid,
      itemNames: ['Milk', 'Eggs', 'Milk'],
    });
    expect(result.structuredContent).toMatchObject({ success: true, purchased: ['Milk', 'Eggs'] });
    expect(mockMoveToRecentList.mock.calls).toEqual([
      [listUuid, 'Milk'],
      [listUuid, 'Eggs'],
    ]);
  });

  it('reports partial completion without retrying or checking off missing items', async () => {
    setupItems();
    mockMoveToRecentList.mockResolvedValueOnce('').mockRejectedValueOnce(new Error('Rate limited'));
    const result = await getTool('markMultipleItemsAsPurchased')!.callback({
      listUuid,
      itemNames: ['Bread', 'Milk', 'Eggs', 'Rice'],
    });
    expect(result.structuredContent).toEqual({
      listUuid,
      success: false,
      purchased: ['Milk'],
      missing: ['Bread'],
      failed: { itemName: 'Eggs', message: 'Rate limited' },
      unprocessed: ['Rice'],
    });
    expect(mockMoveToRecentList).toHaveBeenCalledTimes(2);
  });
  it('registers read and mutation tools with complete metadata', () => {
    for (const name of ['getItems', 'getItemsDetails']) {
      expect(getTool(name)).toMatchObject({
        title: expect.any(String),
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
      });
    }

    for (const name of ['saveItem', 'saveItemBatch', 'removeItem', 'moveToRecentList', 'deleteMultipleItemsFromList']) {
      expect(getTool(name)).toMatchObject({
        title: expect.any(String),
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
      });
      expect(getTool(name)?.inputSchema).toEqual(expect.objectContaining({ '~standard': expect.any(Object) }));
      expect(getTool(name)?.outputSchema).toEqual(expect.objectContaining({ '~standard': expect.any(Object) }));
    }

    expect(getTool('saveItem')?.schema).toEqual({
      listUuid: expect.anything(),
      itemName: expect.anything(),
      specification: expect.anything(),
    });
  });

  it('returns list items as natural structured content', async () => {
    const items = {
      uuid: 'list-1',
      status: 'SHARED',
      purchase: [{ name: 'Milk', specification: '1 L', itemId: 'Milk' }],
      recently: [{ name: 'Bread', specification: '', itemId: 'Bread' }],
    };
    mockGetItems.mockResolvedValue(items);

    const result = await getTool('getItems')!.callback({ listUuid: 'list-1' });

    expect(mockGetItems).toHaveBeenCalledWith('list-1');
    expect(result.structuredContent).toEqual(items);
    expect(result.content[0]?.text).toBe(JSON.stringify(items, null, 2));
  });

  it('returns item details as a root array for MCP 2026 projection', async () => {
    const details = [
      {
        uuid: 'detail-1',
        itemId: 'Milk',
        listUuid: 'list-1',
        userIconItemId: '',
        userSectionId: '',
        assignedTo: '',
        imageUrl: '',
      },
    ];
    mockGetItemsDetails.mockResolvedValue(details);

    const result = await getTool('getItemsDetails')!.callback({ listUuid: 'list-1' });

    expect(mockGetItemsDetails).toHaveBeenCalledWith('list-1');
    expect(result.structuredContent).toEqual(details);
  });

  it('normalizes a successful saveItem mutation', async () => {
    mockSaveItem.mockResolvedValue('');

    const result = await getTool('saveItem')!.callback({
      listUuid: 'list-1',
      itemName: 'Milk',
      specification: '2 L',
    });

    expect(mockSaveItem).toHaveBeenCalledWith('list-1', 'Milk', '2 L');
    expect(result.structuredContent).toEqual({
      success: true,
      listUuid: 'list-1',
      itemName: 'Milk',
      specification: '2 L',
    });
  });

  it('reports only completed changes in both batch responses', async () => {
    const failed = { itemName: 'B', message: 'Rejected' };
    const details = { failed, unprocessed: ['C'] };
    const items = ['A', 'B', 'C'].map((itemName) => ({ itemName }));
    mockSaveItemBatch.mockResolvedValueOnce({ ...details, completed: items.slice(0, 1) });
    mockDeleteMultipleItemsFromList.mockResolvedValueOnce({ ...details, completed: ['A'] });
    const saved = await getTool('saveItemBatch')!.callback({ listUuid, items });
    const removed = await getTool('deleteMultipleItemsFromList')!.callback({ listUuid, itemNames: ['A', 'B', 'C'] });
    expect(saved.structuredContent).toEqual({
      listUuid,
      ...details,
      success: false,
      count: 1,
      items: [{ itemName: 'A', specification: null }],
    });
    expect(removed.structuredContent).toEqual({ listUuid, ...details, success: false, count: 1, itemNames: ['A'] });
  });
  it('queues an update behind a concurrent removal on the same list', async () => {
    let release!: () => void;
    mockRemoveItem.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        release = resolve;
      }),
    );
    mockGetItems.mockResolvedValueOnce({ purchase: [] });
    const removal = getTool('removeItem')!.callback({ listUuid, itemId: 'Milk' });
    const update = getTool('updateItem')!.callback({ listUuid, itemName: 'Milk', specification: '1 L' });
    await Promise.resolve();
    expect(mockGetItems).not.toHaveBeenCalled();
    release();
    await removal;
    expect((await update).isError).toBe(true);
    expect(mockSaveItem).not.toHaveBeenCalled();
  });
  it('queues writes to the same list regardless of UUID casing', async () => {
    const uuid = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    let release!: () => void;
    mockRemoveItem.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        release = resolve;
      }),
    );
    mockGetItems.mockResolvedValueOnce({ purchase: [] });
    const removal = getTool('removeItem')!.callback({ listUuid: uuid, itemId: 'Milk' });
    const update = getTool('updateItem')!.callback({
      listUuid: uuid.toUpperCase(),
      itemName: 'Milk',
      specification: '1 L',
    });
    await Promise.resolve();
    expect(mockGetItems).not.toHaveBeenCalled();
    release();
    await removal;
    expect((await update).isError).toBe(true);
    expect(mockSaveItem).not.toHaveBeenCalled();
  });
  it('normalizes successful batch mutations', async () => {
    const items = [{ itemName: 'Eggs', specification: '12' }, { itemName: 'Apples' }];
    mockSaveItemBatch.mockResolvedValue({ completed: items, failed: null, unprocessed: [] });
    mockDeleteMultipleItemsFromList.mockResolvedValue({ completed: ['Eggs', 'Apples'], failed: null, unprocessed: [] });

    const saveResult = await getTool('saveItemBatch')!.callback({ listUuid: 'list-1', items });
    const deleteResult = await getTool('deleteMultipleItemsFromList')!.callback({
      listUuid: 'list-1',
      itemNames: ['Eggs', 'Apples'],
    });

    expect(mockSaveItemBatch).toHaveBeenCalledWith('list-1', items);
    expect(saveResult.structuredContent).toEqual({
      success: true,
      listUuid: 'list-1',
      count: 2,
      failed: null,
      unprocessed: [],
      items: [
        { itemName: 'Eggs', specification: '12' },
        { itemName: 'Apples', specification: null },
      ],
    });
    expect(mockDeleteMultipleItemsFromList).toHaveBeenCalledWith('list-1', ['Eggs', 'Apples']);
    expect(deleteResult.structuredContent).toEqual({
      success: true,
      listUuid: 'list-1',
      count: 2,
      failed: null,
      unprocessed: [],
      itemNames: ['Eggs', 'Apples'],
    });
  });

  it.each([
    ['removeItem', mockRemoveItem],
    ['moveToRecentList', mockMoveToRecentList],
  ])('normalizes the %s mutation', async (toolName, apiMock) => {
    apiMock.mockResolvedValue('');

    const result = await getTool(toolName)!.callback({ listUuid: 'list-1', itemId: 'Milk' });

    expect(apiMock).toHaveBeenCalledWith('list-1', 'Milk');
    expect(result.structuredContent).toEqual({ success: true, listUuid: 'list-1', itemId: 'Milk' });
  });

  it('marks API failures as MCP errors', async () => {
    mockRemoveItem.mockRejectedValue(new Error('Mutation failed'));

    const result = await getTool('removeItem')!.callback({ listUuid: 'list-1', itemId: 'Milk' });

    expect(result).toEqual({
      content: [{ type: 'text', text: 'Failed to remove item: Mutation failed' }],
      isError: true,
    });
  });
});

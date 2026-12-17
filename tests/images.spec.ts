import { itemImageDataParam, imageItemIdParam } from '../src/schemaShared';
import { getTool, loadServer, mockRemoveItemImage, mockSaveItemImage, mockTools } from './helpers';

describe('image tools', () => {
  let consoleErrorSpy: jest.SpyInstance;

  beforeEach(async () => {
    consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    jest.clearAllMocks();
    mockTools.clear();
    await loadServer();
  });

  afterEach(() => consoleErrorSpy.mockRestore());

  it('requires the UUID from the item details for images', () => {
    expect(imageItemIdParam.itemId.safeParse('Milk').success).toBe(false);
    expect(imageItemIdParam.itemId.safeParse('11111111-2222-4333-8444-555555555555').success).toBe(true);
    expect(itemImageDataParam.imageData.safeParse('A'.repeat(6990508)).success).toBe(false);
  });

  it('rejects local paths and image data larger than 5 MiB', () => {
    expect(itemImageDataParam.imageData.safeParse('/path/to/image.jpg').success).toBe(false);
    expect(itemImageDataParam.imageData.safeParse('aW1hZ2U=').success).toBe(true);
    expect(itemImageDataParam.imageData.safeParse('A'.repeat(6_990_512)).success).toBe(false);
  });

  it('registers both mutations with complete metadata', () => {
    expect(getTool('saveItemImage')).toMatchObject({
      title: 'Save Shopping Item Image',
      schema: { itemId: expect.anything(), imageData: expect.anything() },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
    });
    expect(getTool('removeItemImage')).toMatchObject({
      title: 'Remove Shopping Item Image',
      schema: { itemId: expect.anything() },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
    });
  });

  it('returns a normalized result when saving an image', async () => {
    mockSaveItemImage.mockResolvedValue({ imageUrl: 'https://example.test/image.jpg' });

    const result = await getTool('saveItemImage')!.callback({
      itemId: '11111111-2222-4333-8444-555555555555',
      imageData: 'aW1hZ2U=',
    });

    expect(mockSaveItemImage).toHaveBeenCalledWith('11111111-2222-4333-8444-555555555555', 'aW1hZ2U=');
    expect(result.structuredContent).toEqual({
      success: true,
      itemId: '11111111-2222-4333-8444-555555555555',
      imageUrl: 'https://example.test/image.jpg',
    });
  });

  it('returns a normalized result when removing an image', async () => {
    mockRemoveItemImage.mockResolvedValue('');

    const result = await getTool('removeItemImage')!.callback({ itemId: '11111111-2222-4333-8444-555555555555' });

    expect(mockRemoveItemImage).toHaveBeenCalledWith('11111111-2222-4333-8444-555555555555');
    expect(result.structuredContent).toEqual({ success: true, itemId: '11111111-2222-4333-8444-555555555555' });
  });

  it('marks image API failures as MCP errors', async () => {
    mockSaveItemImage.mockRejectedValue(new Error('Could not save image'));

    const result = await getTool('saveItemImage')!.callback({
      itemId: '11111111-2222-4333-8444-555555555555',
      imageData: 'aW1hZ2U=',
    });

    expect(result).toEqual({
      content: [{ type: 'text', text: 'Failed to save item image: Could not save image' }],
      isError: true,
    });
  });
});

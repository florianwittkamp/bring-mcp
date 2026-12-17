import { z } from 'zod';

export const noArgsSchema = z.strictObject({});

export const listUuidParam = {
  listUuid: z.string().uuid({ message: 'Invalid list UUID' }),
};

export const itemIdParam = {
  itemId: z.string().regex(/\S/, { message: 'Item ID cannot be empty' }),
};

export const itemNameParam = {
  itemName: z.string().regex(/\S/, { message: 'Item name cannot be empty' }),
};

export const itemSpecificationParam = {
  specification: z.string().nullable().optional(),
};

export const imageItemIdParam = {
  itemId: z.uuid().describe('Item UUID from getItemsDetails.uuid, never the item name returned by getItems.'),
};

const MAX_IMAGE_DATA_LENGTH = 6_990_508;
const BASE64_IMAGE_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;

export const itemImageDataParam = {
  imageData: z
    .string()
    .min(1, { message: 'Image data cannot be empty' })
    .max(MAX_IMAGE_DATA_LENGTH, { message: 'Image data exceeds the 5 MiB limit' })
    .refine((value) => value.length <= MAX_IMAGE_DATA_LENGTH && BASE64_IMAGE_PATTERN.test(value), {
      message: 'Image data must be valid base64',
    })
    .refine((value) => Buffer.byteLength(value, 'base64') <= 5 * 1024 * 1024, {
      message: 'Image data must not exceed 5 MiB',
    })
    .refine((value) => value.length % 4 === 0, { message: 'Image data must be valid base64' }),
};

export const batchItemSchema = z.object({
  itemName: z.string().regex(/\S/, { message: 'Item name cannot be empty in batch' }),
  specification: z.string().nullable().optional(),
});

export const saveItemBatchParams = {
  ...listUuidParam,
  items: z.array(batchItemSchema).min(1, { message: 'Items array cannot be empty' }),
};

export const itemNamesArrayParam = {
  itemNames: z
    .array(z.string().regex(/\S/, { message: 'Item name in array cannot be empty' }))
    .min(1, { message: 'Item names array cannot be empty' }),
};

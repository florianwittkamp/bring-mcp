import { checkCancellation } from './cancellation.js';
export type BatchFailure = { itemName: string; message: string };

export async function runBatch<T>(items: T[], name: (item: T) => string, apply: (item: T) => Promise<unknown>) {
  const completed: T[] = [];
  for (const item of items) {
    checkCancellation();
    try {
      await apply(item);
      completed.push(item);
    } catch (error) {
      checkCancellation();
      const failed: BatchFailure = {
        itemName: name(item),
        message: error instanceof Error ? error.message : 'Unknown error',
      };
      return { completed, failed, unprocessed: items.slice(completed.length + 1).map(name) };
    }
  }
  return { completed, failed: null, unprocessed: [] };
}

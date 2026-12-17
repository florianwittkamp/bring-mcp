import { BringApi, type GetItemsResponseEntry } from 'bring-shopping';

import { checkCancellation } from './cancellation.js';
import { z } from 'zod';
import { runBatch } from './batch.js';
import {
  retryDelay,
  REQUEST_TIMEOUT_MS,
  bounded,
  explainError,
  statusOf,
  writeBring,
  readBring,
} from './bringRequest.js';

const imageResponse = z.object({ imageUrl: z.string().optional() });

export class BringClient {
  private bring: BringApi;
  private readonly createApi: () => BringApi;
  private refreshAt = 0;
  private loginPending?: Promise<void>;

  constructor(
    email = process.env.BRING_EMAIL ?? process.env.MAIL,
    password = process.env.BRING_PASSWORD ?? process.env.PW,
  ) {
    if (!email || !password) {
      throw new Error('Missing BRING_EMAIL or BRING_PASSWORD environment variables.');
    }

    this.createApi = () => new BringApi({ mail: email, password });
    this.bring = this.createApi();
  }

  private async login(api: BringApi) {
    await bounded(api.login());
    // SDK 2.1 exposes neither the expiry nor the headers via public accessors.
    const token = api['bearerToken'];
    const payload = token?.split('.')[1];
    if (!payload) throw new Error('Missing Bring! access token.');
    let exp: number;
    try {
      exp = z.object({ exp: z.number() }).parse(JSON.parse(Buffer.from(payload, 'base64url').toString())).exp;
    } catch {
      throw new Error('Invalid Bring! token expiration.');
    }
    const now = Date.now();
    const remaining = exp * 1000 - now;
    if (remaining <= 0) throw new Error('Bring! returned an expired token.');
    this.refreshAt = exp * 1000 - Math.min(60_000, remaining / 2);
    this.bring = api;
  }

  private ensureLoggedIn(rejected?: BringApi): Promise<void> {
    if (this.loginPending) return this.loginPending;
    if (this.bring !== rejected && Date.now() < this.refreshAt) return Promise.resolve();
    // Discard a failed or timed-out login so a late SDK response cannot replace a newer session.
    const candidate = this.refreshAt === 0 ? this.bring : this.createApi();
    this.refreshAt = 0;
    this.loginPending = this.login(candidate)
      .catch((error) => {
        this.bring = this.createApi();
        throw error;
      })
      .finally(() => {
        this.loginPending = undefined;
      });
    return this.loginPending;
  }

  private async request<T>(operation: () => Promise<T>, mode: 'read' | 'write' = 'read'): Promise<T> {
    try {
      checkCancellation();
      await this.ensureLoggedIn();
      const session = this.bring;
      const attempt = () => {
        checkCancellation();
        return mode === 'read' ? bounded(operation()) : operation();
      };
      try {
        return await attempt();
      } catch (error) {
        checkCancellation();
        const status = statusOf(error);
        if (status === 401) {
          await this.ensureLoggedIn(session);
        } else if (mode === 'read' && status !== undefined && [429, 502, 503, 504].includes(status)) {
          const delay = retryDelay(error, status === 429 ? 2000 : 500);
          if (delay > REQUEST_TIMEOUT_MS) throw error;
          await new Promise((resolve) => setTimeout(resolve, delay));
          checkCancellation();
          await this.ensureLoggedIn();
        } else {
          throw error;
        }
        return await attempt();
      }
    } catch (error) {
      throw explainError(error);
    }
  }

  private read<K extends keyof BringApi>(path: () => string, authenticated = true) {
    type Result = BringApi[K] extends (...args: never[]) => Promise<infer T> ? T : never;
    return this.request(() => readBring<Result>(path(), authenticated ? this.bring['headers'] : undefined));
  }

  async loadLists() {
    return this.read<'loadLists'>(() => `bringusers/${this.bring['uuid']}/lists`);
  }
  async getItems(listUuid: string) {
    const list = await this.read<'getItems'>(() => `bringlists/${encodeURIComponent(listUuid)}`);
    if (typeof list?.uuid !== 'string' || list.uuid.toLowerCase() !== listUuid.toLowerCase())
      throw new Error('Bring! returned a different or missing list UUID.');
    const withId = (item: GetItemsResponseEntry) => ({ ...item, itemId: item.name });
    return { ...list, purchase: list.purchase.map(withId), recently: list.recently.map(withId) };
  }
  async getItemsDetails(listUuid: string) {
    return this.read<'getItemsDetails'>(() => `bringlists/${encodeURIComponent(listUuid)}/details`);
  }

  // The SDK concatenates unescaped form fields and ignores failed HTTP statuses.
  private legacyListMutation(listUuid: string, fields: Record<string, string>) {
    return this.request(
      () =>
        writeBring('bringlists/' + encodeURIComponent(listUuid), this.bring['headers'], {
          purchase: '',
          recently: '',
          specification: '',
          remove: '',
          sender: 'null',
          ...fields,
        }),
      'write',
    );
  }

  async saveItem(listUuid: string, itemName: string, specification: string | null | undefined) {
    return this.legacyListMutation(listUuid, { purchase: itemName, specification: specification || '' });
  }
  async removeItem(listUuid: string, itemId: string) {
    return this.legacyListMutation(listUuid, { remove: itemId });
  }
  async moveToRecentList(listUuid: string, itemId: string) {
    return this.legacyListMutation(listUuid, { recently: itemId });
  }

  private imagePath(itemUuid: string) {
    return 'bringlistitemdetails/' + z.uuid().parse(itemUuid) + '/image';
  }

  async saveItemImage(itemUuid: string, imageData: string) {
    const path = this.imagePath(itemUuid);
    const text = await this.request(() => writeBring(path, this.bring['headers'], { imageData }), 'write');
    if (!text.trim()) return {};
    const data: unknown = JSON.parse(text);
    if (data && typeof data === 'object' && 'error' in data) throw new Error('Bring! rejected the image.');
    return imageResponse.parse(data);
  }

  async removeItemImage(itemUuid: string) {
    const path = this.imagePath(itemUuid);
    return this.request(() => writeBring(path, this.bring['headers']), 'write');
  }

  async getAllUsersFromList(listUuid: string) {
    return this.read<'getAllUsersFromList'>(() => `bringlists/${encodeURIComponent(listUuid)}/users`);
  }
  async getUserSettings() {
    return this.read<'getUserSettings'>(() => `bringusersettings/${this.bring['uuid']}`);
  }
  async loadTranslations(locale?: string) {
    return this.read<'loadTranslations'>(() => `articles.${encodeURIComponent(locale || 'en-US')}.json`, false);
  }
  async loadCatalog(locale: string) {
    return this.read<'loadCatalog'>(() => `catalog.${encodeURIComponent(locale)}.json`, false);
  }
  async getPendingInvitations() {
    return this.read<'getPendingInvitations'>(() => `bringusers/${this.bring['uuid']}/invitations?status=pending`);
  }

  async saveItemBatch(listUuid: string, items: { itemName: string; specification?: string | null }[]) {
    return runBatch(
      items,
      (item) => item.itemName,
      (item) => this.saveItem(listUuid, item.itemName, item.specification),
    );
  }

  async deleteMultipleItemsFromList(listUuid: string, itemNames: string[]) {
    return runBatch(
      itemNames,
      (name) => name,
      (name) => this.removeItem(listUuid, name),
    );
  }
}

export type BringService = Pick<
  BringClient,
  | 'loadLists'
  | 'getItems'
  | 'getItemsDetails'
  | 'saveItem'
  | 'saveItemBatch'
  | 'removeItem'
  | 'moveToRecentList'
  | 'saveItemImage'
  | 'removeItemImage'
  | 'getAllUsersFromList'
  | 'getUserSettings'
  | 'loadTranslations'
  | 'loadCatalog'
  | 'getPendingInvitations'
  | 'deleteMultipleItemsFromList'
>;

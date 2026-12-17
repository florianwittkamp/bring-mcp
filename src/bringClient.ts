import { BringApi, BringError, type GetItemsResponseEntry } from 'bring-shopping';

function statusOf(error: unknown) {
  return error instanceof BringError ? error.status : undefined;
}

function explainError(error: unknown) {
  const status = statusOf(error);
  if (status === undefined) return error;
  if (status === 200) return new Error('Bring! returned an application error. Check your account and request.');
  const messages: Record<number, string> = {
    401: 'Authentication failed. Check your Bring! credentials.',
    403: 'Access denied. Check list permissions.',
    404: 'List or item not found.',
    429: 'Too many requests. Wait before retrying.',
  };
  const message =
    messages[status] ?? (status >= 500 ? 'Bring! is temporarily unavailable.' : 'Bring! rejected the request.');
  return new Error(`Bring! request failed (${status}): ${message}`, { cause: error });
}

export class BringClient {
  private readonly bring: BringApi;
  private isLoggedIn = false;
  private tokenExpiresAt: Date | undefined;

  constructor(
    email = process.env.BRING_EMAIL ?? process.env.MAIL,
    password = process.env.BRING_PASSWORD ?? process.env.PW,
  ) {
    if (!email || !password) {
      throw new Error('Missing BRING_EMAIL or BRING_PASSWORD environment variables.');
    }
    this.bring = new BringApi({ mail: email, password });
  }

  private async _login() {
    try {
      await this.bring.login();
      this.isLoggedIn = true;
      const bearerToken = this.bring['bearerToken'];
      if (!bearerToken) throw new Error('Missing Bring! access token.');
      const payload: unknown = JSON.parse(Buffer.from(bearerToken.split('.')[1], 'base64url').toString());
      if (
        !payload ||
        typeof payload !== 'object' ||
        !('exp' in payload) ||
        typeof payload.exp !== 'number' ||
        !Number.isFinite(payload.exp)
      ) {
        throw new Error('Invalid Bring! token expiration.');
      }
      this.tokenExpiresAt = new Date((payload.exp - 10000) * 1000);
    } catch (error) {
      this.isLoggedIn = false; // Ensure isLoggedIn is false if login fails
      throw error;
    }
  }

  private async ensureLoggedIn() {
    if (!this.isLoggedIn || !this.tokenExpiresAt || Date.now() > this.tokenExpiresAt.getTime()) {
      await this._login();
    }
  }

  private async request<T>(operation: () => Promise<T>): Promise<T> {
    try {
      await this.ensureLoggedIn();
      try {
        return await operation();
      } catch (error) {
        if (statusOf(error) !== 401) throw error;
        await this._login();
        return await operation();
      }
    } catch (error) {
      throw explainError(error);
    }
  }

  async loadLists() {
    return this.request(() => this.bring.loadLists());
  }
  async getItems(listUuid: string) {
    const list = await this.request(() => this.bring.getItems(listUuid));
    const withId = (item: GetItemsResponseEntry) => ({ ...item, itemId: item.name });
    return { ...list, purchase: list.purchase.map(withId), recently: list.recently.map(withId) };
  }
  async getItemsDetails(listUuid: string) {
    return this.request(() => this.bring.getItemsDetails(listUuid));
  }
  /**
   * The legacy list-mutation endpoint, sent with correct form encoding.
   *
   * `bring-shopping` builds this body by string concatenation with no escaping
   * (`&purchase=${itemName}&recently=&specification=${specification}&...`), so
   * any `&`, `+` or `%` in a name corrupts the request - silently, because it
   * also never checks the response status:
   *
   *   "Fish & Chips"  -> stored as "Fish"          (truncated at the &)
   *   "Salt + Pepper" -> stored as "Salt   Pepper" (+ decoded as a space)
   *   "50% Cream"     -> never arrives at all      (invalid escape sequence)
   *
   * Going through URLSearchParams fixes both problems at once: values are
   * escaped, and a non-2xx now throws instead of being returned as an ordinary
   * string. Returns the raw body (empty on the usual 204) so callers see
   * exactly what the library used to give them.
   */
  private async legacyListMutation(listUuid: string, fields: Record<string, string>): Promise<string> {
    return this.request(async () => {
      const headers = this.bring['headers'];
      const body = new URLSearchParams({
        purchase: '',
        recently: '',
        specification: '',
        remove: '',
        sender: 'null',
        ...fields,
      }).toString();

      const res = await fetch(`https://api.getbring.com/rest/v2/bringlists/${listUuid}`, {
        method: 'PUT',
        headers: {
          ...headers,
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        },
        body,
      });
      if (!res.ok) {
        throw new BringError({
          status: res.status,
          error: res.statusText,
          path: '/v2/bringlists',
          timestamp: new Date().toISOString(),
        });
      }
      return res.text();
    });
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

  /**
   * Saves an image for an item on a shopping list.
   * @param itemUuid The UUID of the item.
   * @param imageData Base64-encoded image data.
   * @returns A promise that resolves when the image has been saved.
   */
  async saveItemImage(itemUuid: string, imageData: string) {
    return this.request(() => this.bring.saveItemImage(itemUuid, { imageData }));
  }

  /**
   * Removes an image from an item on a shopping list.
   * @param itemUuid The UUID of the item.
   * @returns A promise that resolves when the image has been removed.
   */
  async removeItemImage(itemUuid: string) {
    return this.request(() => this.bring.removeItemImage(itemUuid));
  }

  async getAllUsersFromList(listUuid: string) {
    return this.request(() => this.bring.getAllUsersFromList(listUuid));
  }
  async getUserSettings() {
    return this.request(() => this.bring.getUserSettings());
  }
  async loadTranslations(locale?: string) {
    return this.request(() => this.bring.loadTranslations(locale || 'en-US'));
  }
  async loadCatalog(locale: string) {
    return this.request(() => this.bring.loadCatalog(locale));
  }
  async getPendingInvitations() {
    return this.request(() => this.bring.getPendingInvitations());
  }

  async saveItemBatch(listUuid: string, items: { itemName: string; specification?: string | null }[]) {
    const results = [];
    for (const item of items) {
      const result = await this.saveItem(listUuid, item.itemName, item.specification || '');
      results.push(result);
    }
    return results;
  }

  async deleteMultipleItemsFromList(listUuid: string, itemNames: string[]) {
    const results = [];
    for (const itemName of itemNames) {
      // Assuming itemId is the same as itemName for removal,
      // consistent with how getItems structures it and how removeItem is likely used.
      const result = await this.removeItem(listUuid, itemName);
      results.push(result);
    }
    return results;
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

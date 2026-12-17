import { requestSignal, checkCancellation } from './cancellation.js';
import { BringError } from 'bring-shopping';

export const REQUEST_TIMEOUT_MS = 15_000;

// Bound the SDK login and read wait independently of transport cancellation.
export async function bounded<T>(pending: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      pending,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Bring! request timed out.')), REQUEST_TIMEOUT_MS);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export function statusOf(error: unknown) {
  return error instanceof BringError ? error.status : undefined;
}

export function explainError(error: unknown) {
  const status = statusOf(error);
  if (status === undefined) return error;
  if (error instanceof ResponseError && error.retryAfterMs > REQUEST_TIMEOUT_MS)
    return new Error(
      'Bring! request failed (' + status + '). Retry after ' + Math.ceil(error.retryAfterMs / 1000) + ' seconds.',
    );
  if (status === 200) return new Error('Bring! returned an application error. Check your account and request.');
  const messages: Record<number, string> = {
    401: 'Authentication failed. Check your Bring! credentials.',
    403: 'Access denied. Check list permissions.',
    404: 'List or item not found.',
    429: 'Too many requests. Wait before retrying.',
  };
  const message =
    messages[status] ?? (status >= 500 ? 'Bring! is temporarily unavailable.' : 'Bring! rejected the request.');
  return new Error(`Bring! request failed (${status}): ${message}`);
}

function httpError(status: number) {
  return new BringError({ status, error: 'Request rejected', path: '', timestamp: new Date().toISOString() });
}

function checkEnvelope(data: unknown) {
  if (data === false) throw new Error('Bring! rejected the request.');
  if (!data || typeof data !== 'object' || Array.isArray(data)) return;
  const status = 'status' in data ? Number(data.status) : NaN;
  if (Number.isInteger(status) && status >= 400 && status <= 599) throw httpError(status);
  if (
    ('errors' in data && Array.isArray(data.errors) && data.errors.length > 0) ||
    ('status' in data && typeof data.status === 'string' && /^(error|failed|failure)$/i.test(data.status)) ||
    ('error' in data && data.error) ||
    ('success' in data && data.success === false)
  ) {
    throw new Error('Bring! rejected the request.');
  }
}

function attemptSignal() {
  const signal = requestSignal.getStore();
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

class ResponseError extends BringError {
  constructor(
    status: number,
    readonly retryAfterMs: number,
  ) {
    super({ status, error: 'Request rejected', path: '', timestamp: new Date().toISOString() });
  }
}
export function retryDelay(error: unknown, fallback: number) {
  return error instanceof ResponseError ? Math.max(fallback, error.retryAfterMs) : fallback;
}

async function checkStatus(response: Response) {
  if (response.ok) return;
  await response.body?.cancel().catch(() => undefined);
  const value = response.headers?.get('Retry-After')?.trim() ?? '';
  const delay = /^\d+$/.test(value) ? Number(value) * 1000 : Date.parse(value) - Date.now();
  throw new ResponseError(response.status, delay > 0 ? delay : 0);
}

// The SDK discards HTTP status when the body is not its expected JSON error shape.
export async function readBring<T>(path: string, headers?: Record<string, string>): Promise<T> {
  const url = headers ? 'https://api.getbring.com/rest/v2/' + path : 'https://web.getbring.com/locale/' + path;
  const response = await fetch(url, { headers, signal: attemptSignal(), redirect: 'error' });
  await checkStatus(response);
  const data: unknown = await response.json();
  checkEnvelope(data);
  return data as T;
}

export async function writeBring(
  path: string,
  headers: Record<string, string>,
  fields?: Record<string, string>,
): Promise<string> {
  const signal = attemptSignal();
  let text: string;
  try {
    const response = await fetch('https://api.getbring.com/rest/v2/' + path, {
      method: fields ? 'PUT' : 'DELETE',
      headers: fields ? { ...headers, 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' } : headers,
      body: fields ? new URLSearchParams(fields).toString() : undefined,
      signal,
      redirect: 'error',
    });
    await checkStatus(response);
    text = await response.text();
  } catch (error) {
    checkCancellation();
    if (error instanceof BringError) throw error;
    const reason = signal.aborted ? 'timed out' : 'lost its connection';
    throw new Error(`Bring! write ${reason}. Outcome unknown. Check the list before retrying.`);
  }

  if (text.trim()) {
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error('Unexpected Bring! response. Check the list before retrying.');
    }
    checkEnvelope(data);
  }
  return text;
}

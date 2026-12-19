import { createLogger } from '../logger.js';

const log = createLogger('json-response');

export type JsonResponse = Pick<Response, 'ok' | 'json'> & Partial<Pick<Response, 'body' | 'headers' | 'status'>>;
export type JsonFetcher = (url: string, init: RequestInit) => Promise<JsonResponse>;

/** Enforce byte limits on the decoded response, not merely Content-Length. */
export async function boundedJson(response: JsonResponse, max = 512 * 1024): Promise<unknown> {
  const tooLarge = Number(response.headers?.get('content-length')) > max;
  if (!response.ok || tooLarge) {
    void response.body?.cancel().catch(error => log.debug('Provider body cancellation failed', error));
    throw new Error('Provider response unavailable.');
  }
  if (response.body === undefined) return response.json(); // Small in-memory fixture/adapter.
  if (!response.body) throw new Error('Empty provider response.');
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const result = await reader.read();
      if (result.done) break;
      bytes += result.value.byteLength;
      if (bytes > max) throw new Error('Provider response exceeds size limit.');
      chunks.push(Buffer.from(result.value));
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } finally { void reader.cancel().catch(error => log.debug('Provider reader cancellation failed', error)); }
}

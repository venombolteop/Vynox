export type JsonResponse = Pick<Response, 'ok' | 'json'> & Partial<Pick<Response, 'body' | 'headers' | 'status'>>;
export type JsonFetcher = (url: string, init: RequestInit) => Promise<JsonResponse>;

/** Enforce byte limits on the decoded response, not merely Content-Length. */
export async function boundedJson(response: JsonResponse, max = 512 * 1024, signal?: AbortSignal): Promise<unknown> {
  const tooLarge = Number(response.headers?.get('content-length')) > max;
  if (!response.ok || tooLarge) {
    void response.body?.cancel().catch(() => {});
    throw new Error('Provider response unavailable.');
  }
  if (response.body === undefined) return response.json(); // Small in-memory fixture/adapter.
  if (!response.body) throw new Error('Empty provider response.');
  const reader = response.body.getReader();
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal?.addEventListener('abort', cancel, { once: true });
  const chunks: Buffer[] = [];
  let bytes = 0;
  try {
    signal?.throwIfAborted();
    for (;;) {
      const result = await reader.read();
      signal?.throwIfAborted();
      if (result.done) break;
      bytes += result.value.byteLength;
      if (bytes > max) throw new Error('Provider response exceeds size limit.');
      chunks.push(Buffer.from(result.value));
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } finally {
    signal?.removeEventListener('abort', cancel);
    cancel();
  }
}

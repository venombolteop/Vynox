import { boundedJson } from './json-response.js';

export const mediaApiCodes = {
  timeout: 'Provider operation timed out',
  no_format: 'Provider found no compatible format',
  empty: 'Provider returned no media',
  bad_json: 'Downloader returned invalid metadata',
  download_failed: 'Provider download failed (reason not classified)',
  extraction_failed: 'Provider extraction failed (reason not classified)',
  too_long: 'Track exceeds the provider duration limit',
  age_restricted: 'Source requires age verification',
  private: 'Source is private',
  unavailable: 'Source is unavailable',
  unsupported: 'Provider does not support this source',
  not_found: 'Provider did not find this source',
  bot_blocked: 'Source rejected the provider',
  upstream_timeout: 'Upstream timed out',
  upstream_unavailable: 'Upstream is unavailable',
  internal_error: 'Provider internal error',
  bad_url: 'Provider rejected the source URL',
  bad_scheme: 'Provider rejected the URL scheme',
} as const;
export type MediaApiCode = keyof typeof mediaApiCodes;
export type ApiFailureFields = { serverCode?: MediaApiCode; serverRef?: string; videoPlan?: { max: number; requested: number } };
export const isServerRef = (value: unknown): value is string => typeof value === 'string' && /^err_[a-f0-9]{12}$/.test(value);

const asObject = (value: unknown) => value && typeof value === 'object' ? value as Record<string, unknown> : {};
export async function mediaApiFailureFields(response: Response): Promise<ApiFailureFields> {
  if (!response.body || !/^application\/(?:json|problem\+json)(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '')) {
    void response.body?.cancel().catch(() => {});
    return {};
  }
  try {
    const body = asObject(await boundedJson({ ok: true, body: response.body, headers: response.headers,
      json: () => response.json() }, 16 * 1024, AbortSignal.timeout(1000)));
    const reason = asObject(body.error);
    const code = reason.code;
    const cap = response.status === 403 && typeof body.detail === 'string'
      ? /^Your plan caps video at (\d{3,4})p\. Requested (\d{3,4})p\.$/.exec(body.detail) : null;
    return {
      ...(cap ? { videoPlan: { max: Number(cap[1]), requested: Number(cap[2]) } } : {}),
      ...(typeof code === 'string' && Object.hasOwn(mediaApiCodes, code) ? { serverCode: code as MediaApiCode } : {}),
      ...(isServerRef(reason.error_id) ? { serverRef: reason.error_id } : {}),
    };
  } catch { return {}; }
}

export function retryableMediaApiFailure(status: number, code?: MediaApiCode) {
  if (status === 400) return !!code && ['timeout', 'no_format', 'empty', 'bad_json'].includes(code);
  // A conflicting status and explicit access signal still cannot unlock another route.
  if (code && ['age_restricted', 'private', 'unavailable', 'unsupported', 'not_found', 'bot_blocked', 'too_long'].includes(code)) return false;
  return status === 408 || status >= 500 && status <= 599;
}

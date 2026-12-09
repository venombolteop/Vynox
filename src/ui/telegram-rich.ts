const rich = (content: string) => ({ type: 'html' as const, content, skipEntityDetection: true });
const withoutEmoji = (content: string) => content.replace(/<tg-emoji emoji-id="\d+">([^<]*)<\/tg-emoji>/g, '$1');
const rejected = /^(?:CUSTOM_EMOJI_INVALID|CUSTOM_EMOJI_NOT_ALLOWED|EMOJI_DOCUMENT_INVALID|DOCUMENT_INVALID|RICH_MESSAGE_CUSTOM_EMOJI_INVALID|PREMIUM_ACCOUNT_REQUIRED|ENTITY_BOUNDS_INVALID)$/;

/** Keep the same card layout and retry only a definite Telegram rejection. */
export async function render<T>(content: string, emit: (c: ReturnType<typeof rich>) => Promise<T>): Promise<T> {
  try { return await emit(rich(content)); }
  catch (error) {
    const name = error && typeof error === 'object' && 'text' in error ? String(error.text) : '';
    const normal = withoutEmoji(content);
    if (normal !== content && rejected.test(name)) return emit(rich(normal));
    throw error;
  }
}

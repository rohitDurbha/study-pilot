// Address of the Flask backend. The deployed site is built with
// NEXT_PUBLIC_BACKEND_URL=/backend, which vercel.json sends to the Python
// function on the same Vercel project, and local development falls back to
// the dev server started by backend/main.py.
export const BACKEND_API_URL = (
  process.env.NEXT_PUBLIC_BACKEND_URL?.trim() || 'http://127.0.0.1:5005'
).replace(/\/+$/, '');

// The speech route answers with a path on the backend locally and with an
// inline data URL on Vercel, where a file written by one function instance
// may be missing on the next request.
export function backendAssetUrl(url: string, base: string = BACKEND_API_URL): string {
  if (/^(data:|blob:|https?:)/i.test(url)) return url;
  return `${base}${url.startsWith('/') ? '' : '/'}${url}`;
}
export const SUGGESTION_COOLDOWN = 10000;
export const FOCUS_HISTORY_SIZE = 2;
export const LOW_FOCUS_THRESHOLD = 25;

// The backend refuses a chat message longer than this (MODEL_CHAT_MESSAGE_CHARS
// in backend/prompt_limits.py), so the chat box stops at the same length.
export const CHAT_MESSAGE_MAX_CHARS = 2000;

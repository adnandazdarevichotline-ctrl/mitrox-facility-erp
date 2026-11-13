// Direct Lambda URL (skips the CDN hop); same function is also reachable at /api.
export const API_BASE = 'https://iq3regvtqregpssdjqjgwqjdam0dvnrf.lambda-url.eu-central-1.on.aws/';

const TOKEN_KEY = 'mitrox.token';
const USER_KEY = 'mitrox.user';

export const session = {
  get token() { return localStorage.getItem(TOKEN_KEY); },
  get user() { try { return JSON.parse(localStorage.getItem(USER_KEY)); } catch { return null; } },
  set(token, user) {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    if (user) localStorage.setItem(USER_KEY, JSON.stringify(user));
  },
  clear() { localStorage.removeItem(TOKEN_KEY); localStorage.removeItem(USER_KEY); },
};

export class ApiError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

export async function api(action, params = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (session.token) headers.Authorization = `Bearer ${session.token}`;
  let res;
  try {
    res = await fetch(API_BASE, { method: 'POST', headers, body: JSON.stringify({ action, ...params }) });
  } catch {
    throw new ApiError('Network error — check your connection and try again', 0);
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !action.startsWith('auth.')) {
    session.clear();
    window.dispatchEvent(new CustomEvent('auth:expired'));
  }
  if (!res.ok) throw new ApiError(data.error || `Request failed (${res.status})`, res.status);
  return data;
}

// Shrinks large photos before upload so field uploads stay fast on mobile data.
async function downscale(file, max = 2000) {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size < 600_000) return file;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
    if (scale === 1 && file.size < 2_500_000) return file;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.85));
    return new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' });
  } catch { return file; }
}

export async function uploadFile(entityType, entityId, file, kind = 'document', caption) {
  const f = await downscale(file);
  const mime = f.type || 'application/octet-stream';
  const { uploadUrl, key } = await api('files.uploadUrl', {
    entity_type: entityType, entity_id: entityId, file_name: f.name, mime, size: f.size,
  });
  const put = await fetch(uploadUrl, { method: 'PUT', headers: { 'Content-Type': mime }, body: f });
  if (!put.ok) throw new ApiError(`Upload failed for ${f.name}`, put.status);
  return api('files.attach', {
    entity_type: entityType, entity_id: entityId, key, file_name: f.name, mime, size: f.size, kind, caption,
  });
}

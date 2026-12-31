// ═══════════════════════════════════════════════════════════════
// API Utility — Central API client for all backend requests
// ═══════════════════════════════════════════════════════════════

const API_BASE = import.meta.env.VITE_API_URL || '';
const REQUEST_TIMEOUT_MS = 30000;

async function request(path, options = {}) {
  const url = `${API_BASE}${path}`;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), options.timeoutMs || REQUEST_TIMEOUT_MS);

  const config = {
    headers: { 'Content-Type': 'application/json', ...options.headers },
    signal: controller.signal,
    ...options,
  };

  if (options.body && typeof options.body === 'object') {
    config.body = JSON.stringify(options.body);
  }

  try {
    const response = await fetch(url, config);

    if (!response.ok) {
      const error = await response.json().catch(() => ({ error: 'Request failed' }));
      throw new Error(error.error || error.message || `HTTP ${response.status}`);
    }

    return response.json();
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new Error('Request timed out. Please try again.');
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }
}

// ── Task API ──
export const tasksApi = {
  list: () => request('/api/tasks'),
  create: (task) => request('/api/tasks', { method: 'POST', body: task }),
  update: (id, data) => request(`/api/tasks/${id}`, { method: 'PUT', body: data }),
  move: (id, column_name, position) =>
    request(`/api/tasks/${id}/move`, { method: 'PUT', body: { column_name, position } }),
  reorder: (tasks) =>
    request('/api/tasks/batch/reorder', { method: 'PUT', body: { tasks } }),
  delete: (id) => request(`/api/tasks/${id}`, { method: 'DELETE' }),
};

// ── AI API ──
export const aiApi = {
  chat: (message) => request('/api/ai/chat', { method: 'POST', body: { message } }),
  transcribe: async (audioBlob) => {
    const formData = new FormData();
    const ext = audioBlob.type?.includes('mp4') ? 'm4a' : 'webm';
    formData.append('audio', audioBlob, `voice.${ext}`);

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch(`${API_BASE}/api/ai/transcribe`, {
        method: 'POST',
        body: formData,
        signal: controller.signal,
      });
      if (!response.ok) {
        const error = await response.json().catch(() => ({ error: 'Transcription failed' }));
        throw new Error(error.error || `HTTP ${response.status}`);
      }
      return response.json();
    } finally {
      clearTimeout(timeoutId);
    }
  },
};

// ── Push API ──
export const pushApi = {
  getVapidKey: () => request('/api/push/vapid-key'),
  subscribe: (subscription, deviceName) =>
    request('/api/push/subscribe', { method: 'POST', body: { subscription, deviceName } }),
  unsubscribe: (endpoint) =>
    request('/api/push/unsubscribe', { method: 'DELETE', body: { endpoint } }),
  listSubscriptions: () => request('/api/push/subscriptions'),
  testNotification: () => request('/api/push/test', { method: 'POST' }),
  triggerCronSchedule: () => request('/api/push/cron-trigger', { method: 'POST' }),
};

// ── Settings API ──
export const settingsApi = {
  get: () => request('/api/settings'),
  save: (settings) => request('/api/settings', { method: 'POST', body: settings }),
  update: (key, value) => request(`/api/settings/${key}`, { method: 'PUT', body: { value } }),
};

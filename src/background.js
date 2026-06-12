'use strict';

const DEFAULT_API_URL = 'http://localhost:3000/api';

// ─── Auth helpers ────────────────────────────────────────────
async function getAuthToken() {
  const { authToken } = await chrome.storage.local.get('authToken');
  return authToken || null;
}

async function getSettings() {
  const defaults = {
    apiUrl: DEFAULT_API_URL,
    clerkBridgeUrl: '',
    autoSave: false,
    includeHtml: false
  };
  const { settings } = await chrome.storage.local.get('settings');
  return { ...defaults, ...settings };
}

async function apiRequest(endpoint, customOptions = {}) {
  const { invalidateSessionOn401 = false, ...fetchOpts } = customOptions;
  const settings = await getSettings();
  const token = await getAuthToken();
  const baseUrl = settings.apiUrl || DEFAULT_API_URL;

  const headers = {
    'Content-Type': 'application/json',
    ...fetchOpts.headers
  };

  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const response = await fetch(`${baseUrl}${endpoint}`, {
    ...fetchOpts,
    headers
  });

  if (response.status === 401) {
    if (invalidateSessionOn401) {
      await chrome.storage.local.remove('authToken');
      await chrome.storage.local.remove('user');
    }
    const errBody = await response.json().catch(() => ({ message: response.statusText }));
    throw new Error(
      errBody.message ||
        'Unauthorized (401). This request may not accept your token — check the /jd/raw route on your API.'
    );
  }

  if (!response.ok) {
    const error = await response.json().catch(() => ({ message: response.statusText }));
    throw new Error(error.message || `API error: ${response.status}`);
  }

  return response.json();
}

// ─── Clerk / web app → extension (requires externally_connectable origin)
chrome.runtime.onMessageExternal.addListener((_message, _sender, sendResponse) => {
  void (async () => {
    try {
      const message = _message;
      if (!message || message.type !== 'CLERK_SESSION' || typeof message.token !== 'string') {
        sendResponse({ success: false, error: 'Expected { type: "CLERK_SESSION", token, user? }' });
        return;
      }
      const raw = message.user;
      const user =
        raw && typeof raw === 'object'
          ? {
              email: raw.email || '',
              name: raw.name || raw.firstName || ''
            }
          : { email: message.email || '', name: message.name || '' };
      await chrome.storage.local.set({
        authToken: message.token,
        user
      });
      sendResponse({ success: true });
    } catch (err) {
      sendResponse({ success: false, error: err.message });
    }
  })();
  return true;
});

// ─── Message handler ─────────────────────────────────────────
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handleMessage(message).then(sendResponse).catch(err => {
    sendResponse({ success: false, error: err.message });
  });
  return true;
});

async function handleMessage(message) {
  switch (message.type) {
    case 'LOGIN':
      return handleLogin(message.payload);

    case 'LOGOUT':
      return handleLogout();

    case 'CHECK_AUTH':
      return checkAuth();

    case 'SAVE_JD':
      return saveJobDescription(message.payload);

    case 'GET_HISTORY':
      return getHistory();

    case 'CLEAR_HISTORY':
      return clearHistory();

    case 'SAVE_SETTINGS':
      return saveSettings(message.payload);

    case 'GET_SETTINGS':
      return { success: true, data: await getSettings() };

    case 'URL_CHANGED':
      // Content script broadcasts SPA navigations; no-op here (popup listens too).
      return { success: true };

    default:
      return { success: false, error: 'Unknown message type' };
  }
}

// ─── Login ───────────────────────────────────────────────────
async function handleLogin({ email, password }) {
  try {
    const data = await apiRequest('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password })
    });

    await chrome.storage.local.set({
      authToken: data.token,
      user: { email: data.email, name: data.name }
    });

    return { success: true, data: { email: data.email, name: data.name } };
  } catch (error) {
    return { success: false, error: error.message };
  }
}

async function handleLogout() {
  await chrome.storage.local.remove('authToken');
  await chrome.storage.local.remove('user');
  return { success: true };
}

async function checkAuth() {
  const token = await getAuthToken();
  if (!token) return { success: true, data: { authenticated: false } };

  const { user } = await chrome.storage.local.get('user');
  return { success: true, data: { authenticated: true, user } };
}

// ─── Save JD to API ──────────────────────────────────────────
async function saveJobDescription(jdData) {
  try {
    const data = await apiRequest('/jd/raw', {
      method: 'POST',
      body: JSON.stringify(jdData)
    });

    await addToHistory(jdData);

    return { success: true, data };
  } catch (error) {
    await addToHistory(jdData);
    return { success: false, error: error.message };
  }
}

// ─── Local history ───────────────────────────────────────────
async function addToHistory(jdData) {
  const { history = [] } = await chrome.storage.local.get('history');

  const exists = history.some(item => item.url === jdData.url);
  if (exists) {
    const idx = history.findIndex(item => item.url === jdData.url);
    history[idx] = { ...jdData, savedAt: new Date().toISOString() };
  } else {
    history.unshift({ ...jdData, savedAt: new Date().toISOString() });
  }

  const trimmed = history.slice(0, 50);
  await chrome.storage.local.set({ history: trimmed });
}

async function getHistory() {
  const { history = [] } = await chrome.storage.local.get('history');
  return { success: true, data: history };
}

async function clearHistory() {
  await chrome.storage.local.set({ history: [] });
  return { success: true };
}

// ─── Settings ────────────────────────────────────────────────
async function saveSettings(newSettings) {
  const current = await getSettings();
  const merged = { ...current, ...newSettings };
  await chrome.storage.local.set({ settings: merged });
  return { success: true, data: merged };
}

// ─── SPA navigations (history.pushState) — many apps re-wrap history after load,
// so our content-script hooks miss updates. webNavigation still fires.
const JD_HOST_RE =
  /linkedin\.com|indeed\.com|naukri\.com|wellfound\.com|glassdoor\.|monster\.com|simplyhired\.com/i;

chrome.webNavigation.onHistoryStateUpdated.addListener((details) => {
  if (details.frameId !== 0) return;
  const url = details.url || '';
  if (!JD_HOST_RE.test(url)) return;
  chrome.tabs
    .sendMessage(details.tabId, { type: 'JD_HISTORY_UPDATED', url })
    .catch(() => {});
});

// ─── Install event ───────────────────────────────────────────
chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === 'install') {
    chrome.storage.local.set({
      settings: {
        apiUrl: DEFAULT_API_URL,
        clerkBridgeUrl: '',
        autoSave: false,
        includeHtml: false
      },
      history: []
    });
  }
});

'use strict';

// ─── DOM refs ────────────────────────────────────────────────
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

const loginView = $('#loginView');
const mainView = $('#mainView');
const settingsView = $('#settingsView');

const loginError = $('#loginError');

const settingsBtn = $('#settingsBtn');
const backBtn = $('#backBtn');
const logoutBtn = $('#logoutBtn');
const userAvatar = $('#userAvatar');

const siteBadge = $('#siteBadge');
const siteName = $('#siteName');
const syncStatus = $('#syncStatus');
const syncMsg = $('#syncMsg');

const extractBtn = $('#extractBtn');
const resultCard = $('#resultCard');
const resultTitle = $('#resultTitle');
const resultCompany = $('#resultCompany');
const resultLocation = $('#resultLocation');
const resultSalary = $('#resultSalary');
const resultDescription = $('#resultDescription');
const resultSkills = $('#resultSkills');

const copyBtn = $('#copyBtn');
const saveBtn = $('#saveBtn');

const historySection = $('#historySection');
const historyList = $('#historyList');
const clearHistoryBtn = $('#clearHistoryBtn');

const apiUrlInput = $('#apiUrlInput');
const clerkBridgeUrlInput = $('#clerkBridgeUrlInput');
const autoSaveToggle = $('#autoSaveToggle');
const includeHtmlToggle = $('#includeHtmlToggle');
const shortcutDisplay = $('#shortcutDisplay');
const openShortcutSettingsBtn = $('#openShortcutSettingsBtn');
const clerkSignInBtn = $('#clerkSignInBtn');
const clerkHint = $('#clerkHint');

let latestData = null;
let currentUser = null;
let settings = {};
/** Incremented on URL / tab changes so in-flight extracts don’t paint stale JDs. */
let tabContextEpoch = 0;

// ─── Init ────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', init);

async function init() {
  const authResult = await sendMessage({ type: 'CHECK_AUTH' });

  if (authResult?.data?.authenticated) {
    currentUser = authResult.data.user;
    showMainView();
  } else {
    showView('login');
  }

  await loadSettings();
  detectCurrentSite();
  loadHistory();
  registerTabContextRefresh();
  registerAuthStorageListener();
}

let tabRefreshTimer = null;
let tabListenersRegistered = false;

/** Clear last extract + sync UI and re-detect site (same as “reopening” the popup). */
async function refreshPopupForActiveTab() {
  tabContextEpoch += 1;
  latestData = null;
  resultCard.classList.add('hidden');
  syncStatus.classList.add('hidden');
  extractBtn.classList.remove('loading');
  const extractLabel = extractBtn.querySelector('span');
  if (extractLabel) extractLabel.textContent = 'Extract Job Description';
  await detectCurrentSite();
}

function scheduleRefreshPopupForActiveTab() {
  clearTimeout(tabRefreshTimer);
  tabRefreshTimer = setTimeout(() => {
    void refreshPopupForActiveTab();
  }, 120);
}

function registerTabContextRefresh() {
  if (tabListenersRegistered) return;
  tabListenersRegistered = true;

  chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
    if (changeInfo.url === undefined) return;
    void chrome.tabs.query({ active: true, currentWindow: true }).then((tabs) => {
      const active = tabs[0];
      if (!active || active.id !== tabId) return;
      scheduleRefreshPopupForActiveTab();
    });
  });

  chrome.tabs.onActivated.addListener(async (activeInfo) => {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tabs[0] || tabs[0].id !== activeInfo.tabId) return;
    scheduleRefreshPopupForActiveTab();
  });
}

// ─── View management ─────────────────────────────────────────
function showView(view) {
  loginView.classList.add('hidden');
  mainView.classList.add('hidden');
  settingsView.classList.add('hidden');

  if (view === 'login') loginView.classList.remove('hidden');
  if (view === 'main') mainView.classList.remove('hidden');
  if (view === 'settings') settingsView.classList.remove('hidden');
}

function showMainView() {
  showView('main');
  updateUserUI();
}

function updateUserUI() {
  if (currentUser) {
    const initials = (currentUser.name || currentUser.email || '?')
      .split(' ')
      .map(w => w[0])
      .join('')
      .slice(0, 2)
      .toUpperCase();
    userAvatar.textContent = initials;
    userAvatar.classList.remove('hidden');
    saveBtn.classList.remove('hidden');
  } else {
    userAvatar.classList.add('hidden');
    saveBtn.classList.add('hidden');
  }
}

// ─── Legacy email/password (disabled — `<details>` block is commented in popup.html) ───
/*
loginForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  loginError.classList.add('hidden');
  const btnText = loginBtn.querySelector('.btn-text');
  const btnLoader = loginBtn.querySelector('.btn-loader');
  btnText.classList.add('hidden');
  btnLoader.classList.remove('hidden');
  loginBtn.disabled = true;
  const result = await sendMessage({
    type: 'LOGIN',
    payload: { email: emailInput.value.trim(), password: passwordInput.value }
  });
  btnText.classList.remove('hidden');
  btnLoader.classList.add('hidden');
  loginBtn.disabled = false;
  if (result?.success) {
    currentUser = result.data;
    showMainView();
  } else {
    loginError.textContent = result?.error || 'Login failed. Check your credentials.';
    loginError.classList.remove('hidden');
  }
});
skipLoginBtn.addEventListener('click', async () => {
  await chrome.storage.local.set({ skippedLogin: true });
  showMainView();
});
*/

clerkSignInBtn?.addEventListener('click', () => {
  loginError.classList.add('hidden');
  try {
    const base = resolveClerkBridgeBase().replace(/\/$/, '');
    const u = new URL(base);
    u.searchParams.set('extId', chrome.runtime.id);
    chrome.tabs.create({ url: u.href });
    if (clerkHint) {
      clerkHint.textContent =
        'Finish Clerk sign-in in the new tab. When your app sends the token, this extension signs you in automatically—reopen the popup if the view does not update.';
      clerkHint.classList.remove('hidden');
    }
  } catch (e) {
    loginError.textContent =
      e.message || 'Open Settings (gear) and set your API URL or Clerk bridge page.';
    loginError.classList.remove('hidden');
  }
});

function resolveClerkBridgeBase() {
  const explicit =
    (clerkBridgeUrlInput?.value || '').trim() || (settings.clerkBridgeUrl || '').trim();
  if (explicit) return explicit;
  const api = (apiUrlInput?.value || '').trim() || (settings.apiUrl || '').trim();
  if (!api) {
    throw new Error('Set API endpoint or Clerk bridge page in Settings.');
  }
  return new URL(api).origin + '/jd-extension-clerk';
}

let authStorageListenerRegistered = false;
function registerAuthStorageListener() {
  if (authStorageListenerRegistered) return;
  authStorageListenerRegistered = true;
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes.authToken) return;
    void (async () => {
      const authResult = await sendMessage({ type: 'CHECK_AUTH' });
      if (authResult?.data?.authenticated) {
        currentUser = authResult.data.user;
        clerkHint?.classList.add('hidden');
        if (!loginView.classList.contains('hidden')) {
          showMainView();
        }
        updateUserUI();
      }
    })();
  });
}

// ─── Settings ────────────────────────────────────────────────
settingsBtn.addEventListener('click', () => {
  showView('settings');
  void refreshShortcutDisplay();
});
backBtn.addEventListener('click', () => showView('main'));

logoutBtn?.addEventListener('click', async () => {
  await sendMessage({ type: 'LOGOUT' });
  currentUser = null;
  showView('login');
});

apiUrlInput.addEventListener('change', () => saveCurrentSettings());
clerkBridgeUrlInput?.addEventListener('change', () => saveCurrentSettings());
autoSaveToggle.addEventListener('change', () => saveCurrentSettings());
includeHtmlToggle.addEventListener('change', () => saveCurrentSettings());

async function refreshShortcutDisplay() {
  if (!shortcutDisplay) return;
  try {
    const commands = await chrome.commands.getAll();
    const openPopup = commands.find(c => c.name === '_execute_action');
    shortcutDisplay.textContent = openPopup?.shortcut
      ? openPopup.shortcut
      : 'Not set — use button below to assign';
  } catch {
    shortcutDisplay.textContent = '—';
  }
}

openShortcutSettingsBtn?.addEventListener('click', () => {
  const url = 'chrome://extensions/shortcuts';
  chrome.tabs.create({ url }, () => {
    if (chrome.runtime.lastError) {
      void navigator.clipboard.writeText(url).catch(() => {});
      window.alert(
        'Chrome blocked opening that page automatically. Paste this in the address bar:\n\n' + url
      );
    }
  });
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  void detectCurrentSite();
  if (settingsView && !settingsView.classList.contains('hidden')) {
    void refreshShortcutDisplay();
  }
});

async function loadSettings() {
  const result = await sendMessage({ type: 'GET_SETTINGS' });
  if (result?.success) {
    settings = result.data;
    apiUrlInput.value = settings.apiUrl || '';
    if (clerkBridgeUrlInput) clerkBridgeUrlInput.value = settings.clerkBridgeUrl || '';
    autoSaveToggle.checked = settings.autoSave || false;
    includeHtmlToggle.checked = settings.includeHtml || false;
  }
}

async function saveCurrentSettings() {
  settings = {
    apiUrl: apiUrlInput.value.trim(),
    clerkBridgeUrl: (clerkBridgeUrlInput?.value || '').trim(),
    autoSave: autoSaveToggle.checked,
    includeHtml: includeHtmlToggle.checked
  };
  await sendMessage({ type: 'SAVE_SETTINGS', payload: settings });
}

// ─── Site detection ──────────────────────────────────────────
async function detectCurrentSite() {
  const inferSiteFromUrl = (rawUrl = '') => {
    try {
      const { hostname } = new URL(rawUrl);
      if (hostname.includes('linkedin.com')) return { name: 'LinkedIn', supported: true };
      if (hostname.includes('indeed.com')) return { name: 'Indeed', supported: true };
      if (hostname.includes('naukri.com')) return { name: 'Naukri', supported: true };
      if (hostname.includes('wellfound.com')) return { name: 'Wellfound', supported: true };
      if (hostname.includes('glassdoor.com') || hostname.includes('glassdoor.co.in')) {
        return { name: 'Glassdoor', supported: true };
      }
      return { name: hostname || 'Unknown site', supported: false };
    } catch {
      return { name: 'Unknown site', supported: false };
    }
  };

  const paintSiteBadge = (info) => {
    siteName.textContent = info.name;
    siteBadge.classList.remove('supported', 'unsupported');
    siteBadge.classList.add(info.supported ? 'supported' : 'unsupported');
  };

  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const tab = tabs[0];
    if (!tab) return;

    const response = await chrome.tabs.sendMessage(tab.id, { type: 'GET_SITE_INFO' });

    if (response) return paintSiteBadge(response);
    paintSiteBadge(inferSiteFromUrl(tab.url));
  } catch {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true }).catch(() => []);
    paintSiteBadge(inferSiteFromUrl(tabs?.[0]?.url));
  }
}

// ─── Extract ─────────────────────────────────────────────────
extractBtn.addEventListener('click', async () => {
  const extractEpochAtStart = tabContextEpoch;
  extractBtn.classList.add('loading');
  extractBtn.querySelector('span').textContent = 'Extracting...';
  resultCard.classList.add('hidden');
  syncStatus.classList.add('hidden');
  await detectCurrentSite();

  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const tab = tabs[0];

    if (!tab) throw new Error('No active tab found');

    const response = await chrome.tabs.sendMessage(tab.id, { type: 'EXTRACT_JD' });

    if (chrome.runtime.lastError) {
      throw new Error(chrome.runtime.lastError.message);
    }

    if (extractEpochAtStart !== tabContextEpoch) {
      return;
    }

    if (!response?.success) {
      throw new Error(response?.error || 'Extraction failed');
    }

    latestData = response.data;
    displayResult(latestData);

    if (settings.autoSave && currentUser) {
      await saveToRepo();
    }

  } catch (error) {
    if (extractEpochAtStart !== tabContextEpoch) {
      return;
    }
    resultCard.classList.remove('hidden');
    resultTitle.textContent = 'Error';
    resultCompany.textContent = '';
    resultDescription.textContent = error.message;
    resultLocation.classList.add('hidden');
    resultSalary.classList.add('hidden');
    resultSkills.classList.add('hidden');
  } finally {
    if (extractEpochAtStart === tabContextEpoch) {
      extractBtn.classList.remove('loading');
      extractBtn.querySelector('span').textContent = 'Extract Job Description';
    }
  }
});

function displayResult(data) {
  resultCard.classList.remove('hidden');
  resultTitle.textContent = data.title || 'Untitled';
  resultCompany.textContent = data.company || '';

  if (data.location) {
    resultLocation.classList.remove('hidden');
    resultLocation.querySelector('span').textContent = data.location;
  } else {
    resultLocation.classList.add('hidden');
  }

  if (data.salary) {
    resultSalary.classList.remove('hidden');
    resultSalary.querySelector('span').textContent = data.salary;
  } else {
    resultSalary.classList.add('hidden');
  }

  const descPreview = data.description?.slice(0, 500) || 'No description found';
  resultDescription.textContent = descPreview + (data.description?.length > 500 ? '...' : '');

  if (data.skills && data.skills.length > 0) {
    resultSkills.classList.remove('hidden');
    resultSkills.innerHTML = data.skills
      .slice(0, 10)
      .map(s => `<span class="skill-tag">${s}</span>`)
      .join('');
  } else {
    resultSkills.classList.add('hidden');
  }
}

// ─── Copy ────────────────────────────────────────────────────
copyBtn.addEventListener('click', async () => {
  if (!latestData) return;

  await navigator.clipboard.writeText(JSON.stringify(latestData, null, 2));
  const originalText = copyBtn.querySelector('span').textContent;
  copyBtn.querySelector('span').textContent = 'Copied!';
  setTimeout(() => {
    copyBtn.querySelector('span').textContent = originalText;
  }, 1500);
});

// ─── Save to repo ────────────────────────────────────────────
saveBtn.addEventListener('click', saveToRepo);

async function saveToRepo() {
  if (!latestData) return;

  const originalText = saveBtn.querySelector('span').textContent;
  saveBtn.querySelector('span').textContent = 'Saving...';
  saveBtn.disabled = true;

  const result = await sendMessage({ type: 'SAVE_JD', payload: latestData });

  saveBtn.disabled = false;

  if (result?.success) {
    saveBtn.querySelector('span').textContent = 'Saved!';
    syncStatus.classList.remove('hidden');
    syncMsg.textContent = 'Synced to repository';
    loadHistory();
  } else {
    saveBtn.querySelector('span').textContent = 'Failed';
    syncStatus.classList.remove('hidden');
    syncMsg.textContent = result?.error || 'Save failed';
  }

  setTimeout(() => {
    saveBtn.querySelector('span').textContent = originalText;
  }, 2000);
}

// ─── History ─────────────────────────────────────────────────
async function loadHistory() {
  const result = await sendMessage({ type: 'GET_HISTORY' });
  if (!result?.success || !result.data?.length) {
    historySection.classList.add('hidden');
    return;
  }

  historySection.classList.remove('hidden');
  const items = result.data.slice(0, 10);

  historyList.innerHTML = items.map(item => `
    <div class="history-item" data-url="${item.url}">
      <div class="history-item-info">
        <div class="history-item-title">${item.title || 'Untitled'}</div>
        <div class="history-item-meta">${item.company || ''} ${item.savedAt ? '· ' + timeAgo(item.savedAt) : ''}</div>
      </div>
      <span class="history-item-site">${item.site}</span>
    </div>
  `).join('');

  historyList.querySelectorAll('.history-item').forEach(el => {
    el.addEventListener('click', () => {
      const url = el.dataset.url;
      const item = result.data.find(i => i.url === url);
      if (item) {
        latestData = item;
        displayResult(item);
      }
    });
  });
}

clearHistoryBtn.addEventListener('click', async () => {
  await sendMessage({ type: 'CLEAR_HISTORY' });
  historySection.classList.add('hidden');
  historyList.innerHTML = '';
});

// ─── Utils ───────────────────────────────────────────────────
function sendMessage(message) {
  return new Promise(resolve => {
    chrome.runtime.sendMessage(message, response => {
      if (chrome.runtime.lastError) {
        resolve({ success: false, error: chrome.runtime.lastError.message });
      } else {
        resolve(response);
      }
    });
  });
}

// SPA history + content script; full navigations also hit tabs.onUpdated below
chrome.runtime.onMessage.addListener((message) => {
  if (message.type === 'URL_CHANGED') {
    scheduleRefreshPopupForActiveTab();
  }
});

function timeAgo(dateStr) {
  const seconds = Math.floor((Date.now() - new Date(dateStr).getTime()) / 1000);
  if (seconds < 60) return 'just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86400)}d ago`;
}

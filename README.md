# JD Extractor Pro

A production-ready Chrome extension that extracts job descriptions from major job platforms and syncs them to your backend repository via API.

## Supported Sites

| Platform | Status | Selectors |
|----------|--------|-----------|
| LinkedIn | ✅ Working | Job detail page |
| Indeed | ✅ Fixed | Job detail & search results |
| Naukri | ✅ New | Job listings & detail |
| Wellfound | ✅ New | Company job pages |
| Glassdoor | ✅ New | Job listings |
| Generic | ✅ Fallback | Any job page (heuristic) |

## Installation

1. Open `chrome://extensions/`
2. Enable "Developer mode"
3. Click "Load unpacked"
4. Select the `src/` folder
5. The UI opens from the toolbar in Chrome’s **side panel** (Chrome 114+). It stays open while you use the page; close it with the panel’s **×** or the side-panel toggle. (Dropdown popups always close when you click outside—this is a Chrome limitation we avoid by using the side panel.)

## Features

- **Multi-site extraction** — LinkedIn, Indeed, Naukri, Wellfound, Glassdoor + generic fallback
- **Clerk sign-in** — Opens your web app; JWT is sent to the extension via `chrome.runtime` (see README)
- **API sync** — `Authorization: Bearer` matches your Clerk-protected API
- **Local history** — Last 50 extractions stored locally
- **Auto-save** — Optional automatic save on extract
- **Modern UI** — Side panel (stays open while browsing) with site detection

## Authentication

### Clerk (recommended)

The extension stores a **Clerk session JWT** (same `Authorization: Bearer` your API already expects from the web app).

1. **Extension manifest** — Under `externally_connectable.matches`, Chrome only exposes `window.chrome.runtime` on **origins you list** (your **web app URL**, not the extension ID). This repo includes `localhost` ports and `https://*.vercel.app/*` / `https://*.netlify.app/*`. For a **custom domain** (e.g. `https://app.example.com`), add a line like `"https://app.example.com/*"`, save `manifest.json`, then **Reload** the extension on `chrome://extensions` and **hard-refresh** (`⌘⇧R` / `Ctrl+Shift+R`) the bridge page tab.

### “The Chrome runtime API is not available”

That message means the **page origin** is not in `externally_connectable.matches`.

- **Fix:** Open `src/manifest.json` → `externally_connectable` → `matches` → add your exact origin (scheme + host + port if not 443/80), e.g. `"https://jobs.mycompany.com/*"`.
- **Reload** the unpacked extension, then reload the tab where the bridge page runs.
- Use **Chrome** (Chromium). `chrome.runtime` is not available in Safari/Firefox or inside some iframes.
- **Extension ID** (`cdbgkcbmeiegbemaonpeijhnephbcnmk`, etc.) is only used as the **first argument** to `sendMessage`; it does **not** replace adding your site to `externally_connectable`.

2. **Settings** — Set **API endpoint** (`https://your-app.com/api`) and optionally **Clerk bridge page** (defaults to `{API origin}/jd-extension-clerk`).

3. **Web app** — Add a route (e.g. `app/jd-extension-clerk/page.tsx`) that runs **after** the user is signed in with Clerk, gets a token, and sends it to the extension:

```tsx
'use client';

import { useAuth } from '@clerk/nextjs';
import { useEffect, useState } from 'react';

export default function JdExtensionClerkPage() {
  const { isSignedIn, isLoaded, getToken, user } = useAuth();
  const [status, setStatus] = useState('');

  useEffect(() => {
    if (!isLoaded || !isSignedIn) return;

    const extId = new URLSearchParams(window.location.search).get('extId');

    (async () => {
      try {
        const token = await getToken();
        const chromeRuntime = typeof window !== 'undefined' && window.chrome?.runtime;
        if (!token || !extId || !chromeRuntime?.sendMessage) {
          setStatus('Missing token, extId, or Chrome extension API.');
          return;
        }
        chromeRuntime.sendMessage(
          extId,
          {
            type: 'CLERK_SESSION',
            token,
            user: {
              email: user?.primaryEmailAddress?.emailAddress,
              name: user?.fullName || user?.firstName
            }
          },
          (res) => {
            const err = typeof window !== 'undefined' ? window.chrome?.runtime?.lastError : undefined;
            if (err?.message) {
              setStatus(err.message);
              return;
            }
            setStatus(
              res?.success ? 'Connected. You can close this tab and return to the extension.' : res?.error || 'Failed'
            );
          }
        );
      } catch (e) {
        setStatus(e instanceof Error ? e.message : 'Error');
      }
    })();
  }, [isLoaded, isSignedIn, getToken, user]);

  return (
    <div style={{ padding: 24, fontFamily: 'system-ui' }}>
      <h1>JD Extractor</h1>
      <p>{status || 'Preparing…'}</p>
    </div>
  );
}
```

Fix typo in README: `windowlocation` → `window.location`

I'll fix in the actual paste.

4. **Backend** — Protect `POST /jobs` with [Clerk server auth](https://clerk.com/docs/references/nextjs/auth-middleware) (verify the JWT from `Authorization` the same way as your web app).

### Legacy: email & password

The extension can still call `POST /api/auth/login` if you keep that route (see below). Prefer Clerk for new setups.

## API Contract

Your backend should implement:

### `POST /api/auth/login` (optional legacy)
```json
{
  "email": "user@example.com",
  "password": "password123"
}
```

**Response (200):**
```json
{
  "token": "jwt-token-here",
  "email": "user@example.com",
  "name": "User Name"
}
```

### `POST /api/jobs`

**Headers:** `Authorization: Bearer <token>`

**Request:**
```json
{
  "site": "linkedin",
  "title": "Software Engineer",
  "company": "Company Name",
  "location": "Remote",
  "salary": "$100k - $150k",
  "description": "Full job description text...",
  "skills": ["JavaScript", "React"],
  "url": "https://linkedin.com/jobs/view/123",
  "extractedAt": "2026-05-13T10:00:00.000Z"
}
```

**Response (201):**
```json
{
  "id": "uuid",
  "message": "Job saved successfully"
}
```

### Error Responses

- `401` — Token expired/invalid (extension will prompt re-login)
- `400` — Validation error
- `500` — Server error

## Configuration

In the extension settings:

- **API Endpoint** — Your backend URL (default: `http://localhost:3000/api`)
- **Auto-save** — Automatically save when extracting
- **Include HTML** — Send raw HTML along with text

## Development

```bash
# No build step needed — pure vanilla JS extension
# Just load src/ as unpacked extension

# To add icons, open src/icons/generate-icons.html in browser
# and save the canvas outputs as icon16.png, icon48.png, icon128.png
```

## Project Structure

```
src/
├── manifest.json      # Extension manifest (MV3)
├── background.js      # Service worker (API, auth, storage)
├── content.js         # Content script (extraction logic)
├── popup.html         # Popup markup
├── popup.js           # Popup logic (UI, events)
├── styles.css         # Popup styles
└── icons/             # Extension icons
```

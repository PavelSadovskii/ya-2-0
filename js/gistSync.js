// Private GitHub Gist Sync for iPhone XR <-> MacBook
// Stores app state JSON (excluding secrets like tokens & API keys!) in a private Gist.

const GIST_FILENAME = 'ya-2-0-sync.json';
const GIST_DESCRIPTION = 'Я 2.0 — приватная синхронизация планера';

function stripSecrets(state) {
  const clone = structuredClone(state);
  if (clone.settings) {
    clone.settings.geminiApiKey = '';
    clone.settings.githubToken = '';
  }
  return clone;
}

function restoreLocalSecrets(remoteState, localSettings) {
  const merged = structuredClone(remoteState);
  merged.settings = {
    ...(merged.settings || {}),
    geminiApiKey: localSettings.geminiApiKey || '',
    githubToken: localSettings.githubToken || '',
    gistId: localSettings.gistId || '',
    hasCustomWallpaper: localSettings.hasCustomWallpaper || false
  };
  return merged;
}

async function ghFetch(url, token, options = {}) {
  const resp = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      ...(options.headers || {})
    }
  });
  if (!resp.ok) {
    const msg = await resp.text().catch(() => '');
    throw new Error(`GitHub API (${resp.status}): ${msg.slice(0, 140) || 'проверьте токен с правом gist'}`);
  }
  return resp.json();
}

export async function findOrCreateGist(token, currentGistId, state) {
  if (currentGistId) return currentGistId;

  // Search existing private gists for ya-2-0-sync.json
  const gists = await ghFetch('https://api.github.com/gists?per_page=50', token);
  const existing = (gists || []).find((g) => g.files && g.files[GIST_FILENAME]);
  if (existing) return existing.id;

  // Create new private gist
  const created = await ghFetch('https://api.github.com/gists', token, {
    method: 'POST',
    body: JSON.stringify({
      description: GIST_DESCRIPTION,
      public: false,
      files: {
        [GIST_FILENAME]: {
          content: JSON.stringify(stripSecrets(state), null, 2)
        }
      }
    })
  });
  return created.id;
}

export async function syncWithGist(state, mode = 'auto') {
  const token = state.settings?.githubToken?.trim();
  if (!token) {
    throw new Error('Введите GitHub Token (с правом gist) в Настройках.');
  }

  const gistId = await findOrCreateGist(token, state.settings.gistId?.trim(), state);
  const gist = await ghFetch(`https://api.github.com/gists/${gistId}`, token);
  const file = gist.files?.[GIST_FILENAME];

  let remoteState = null;
  if (file && file.content) {
    try {
      remoteState = JSON.parse(file.content);
    } catch (_) {}
  }

  const localTime = Date.parse(state.updatedAt || 0) || 0;
  const remoteTime = Date.parse(remoteState?.updatedAt || 0) || 0;

  if (mode === 'pull' || (mode === 'auto' && remoteState && remoteTime > localTime)) {
    const restored = restoreLocalSecrets(remoteState, state.settings);
    restored.settings.gistId = gistId;
    restored.settings.lastSyncAt = new Date().toISOString();
    return { action: 'pulled', state: restored, gistId };
  }

  // Push local state to private Gist
  const payload = stripSecrets(state);
  payload.settings.gistId = gistId;
  payload.settings.lastSyncAt = new Date().toISOString();

  await ghFetch(`https://api.github.com/gists/${gistId}`, token, {
    method: 'PATCH',
    body: JSON.stringify({
      files: {
        [GIST_FILENAME]: {
          content: JSON.stringify(payload, null, 2)
        }
      }
    })
  });

  state.settings.gistId = gistId;
  state.settings.lastSyncAt = payload.settings.lastSyncAt;
  return { action: 'pushed', state, gistId };
}

import { createInitialState, todayKey } from './seed.js';

const DB_NAME = 'ya20_offline_db';
const DB_VERSION = 1;
const STORE_STATE = 'app_state';
const STORE_MEDIA = 'media';

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_STATE)) {
        db.createObjectStore(STORE_STATE);
      }
      if (!db.objectStoreNames.contains(STORE_MEDIA)) {
        db.createObjectStore(STORE_MEDIA);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function loadState() {
  try {
    const db = await openDB();
    const saved = await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_STATE, 'readonly');
      const req = tx.objectStore(STORE_STATE).get('main');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    if (saved && typeof saved === 'object') {
      return normalizeState(saved);
    }
  } catch (err) {
    console.warn('IndexedDB unavailable, falling back to localStorage:', err);
    try {
      const raw = localStorage.getItem('ya20_state_fallback');
      if (raw) return normalizeState(JSON.parse(raw));
    } catch (_) {}
  }
  const initial = createInitialState();
  await saveState(initial);
  return initial;
}

export async function saveState(state) {
  state.updatedAt = new Date().toISOString();
  try {
    const db = await openDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_STATE, 'readwrite');
      tx.objectStore(STORE_STATE).put(state, 'main');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (err) {
    console.warn('IndexedDB save fallback:', err);
  }
  try {
    localStorage.setItem('ya20_state_fallback', JSON.stringify(state));
  } catch (_) {}
}

export async function saveWallpaper(dataUrl) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_MEDIA, 'readwrite');
    if (dataUrl) {
      tx.objectStore(STORE_MEDIA).put(dataUrl, 'wallpaper');
    } else {
      tx.objectStore(STORE_MEDIA).delete('wallpaper');
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function loadWallpaper() {
  try {
    const db = await openDB();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_MEDIA, 'readonly');
      const req = tx.objectStore(STORE_MEDIA).get('wallpaper');
      req.onsuccess = () => resolve(req.result || '');
      req.onerror = () => reject(req.error);
    });
  } catch {
    return '';
  }
}

export function normalizeState(raw) {
  const base = createInitialState();
  const merged = {
    ...base,
    ...raw,
    settings: { ...base.settings, ...(raw.settings || {}) },
    rituals: { ...base.rituals, ...(raw.rituals || {}) }
  };
  // Auto-reset daily rituals if new day
  const today = todayKey();
  if (merged.rituals.lastResetDate !== today) {
    merged.rituals.lastResetDate = today;
    merged.rituals.items = (merged.rituals.items || []).map((item) => ({ ...item, done: false }));
  }
  // Backfill scheduleDays for goals created before scheduling existed
  const defaultSchedules = {
    g_pushups: [1, 3, 5],
    g_blog: [6, 7],
    g_squats: [2, 4, 6],
    g_walk: [1, 2, 3, 4, 5]
  };
  merged.goals = (merged.goals || []).map((g) => {
    if (!Array.isArray(g.scheduleDays) || g.scheduleDays.length === 0) {
      return { ...g, scheduleDays: defaultSchedules[g.id] || [1, 3, 5] };
    }
    return g;
  });

  // One-time merge of study / languages / Detectit + all 7 self-improvement spheres + realistic pushup pyramid
  if ((merged.seedPatchVersion || 0) < 3) {
    const existingSphereIds = new Set((merged.spheres || []).map((s) => s.id));
    base.spheres.forEach((sp) => {
      if (!existingSphereIds.has(sp.id)) merged.spheres.push(sp);
    });
    const existingGoalIds = new Set((merged.goals || []).map((g) => g.id));
    base.goals.forEach((bg) => {
      if (!existingGoalIds.has(bg.id)) merged.goals.push(bg);
    });
    // Upgrade pushups starter stages to realistic fatigue curve [10,9,8,8,6] if still on old flat 5x10
    const pushups = merged.goals.find((g) => g.id === 'g_pushups');
    const basePushups = base.goals.find((g) => g.id === 'g_pushups');
    if (pushups && basePushups && !pushups.stages?.[0]?.setTargets) {
      pushups.stages = basePushups.stages;
      pushups.currentStageIndex = Math.min(pushups.currentStageIndex || 0, pushups.stages.length - 1);
    }
    const existingTaskIds = new Set((merged.tasks || []).map((t) => t.id));
    base.tasks.forEach((bt) => {
      if (!existingTaskIds.has(bt.id)) merged.tasks.push(bt);
    });
    merged.uniSchedule = Array.isArray(merged.uniSchedule) ? merged.uniSchedule : [];
    merged.seedPatchVersion = 3;
  }

  return merged;
}

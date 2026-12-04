const DRAFT_PREFIX = "swallowcare-draft-v1:";

const keyFor = (user, assessment) =>
  `${DRAFT_PREFIX}${user.id}:${assessment.session_id}:${assessment.recompute_version}`;

export function loadDraft(user, assessment) {
  if (!user || !assessment) return null;
  try {
    const raw = window.sessionStorage.getItem(keyFor(user, assessment));
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function saveDraft(user, assessment, draft) {
  if (!user || !assessment) return false;
  try {
    window.sessionStorage.setItem(keyFor(user, assessment), JSON.stringify(draft));
    return true;
  } catch {
    return false;
  }
}

export function clearDraft(user, assessment) {
  if (!user || !assessment) return;
  try {
    window.sessionStorage.removeItem(keyFor(user, assessment));
  } catch {
    /* ignore */
  }
}

export function clearAllDrafts() {
  try {
    const keys = [];
    for (let i = 0; i < window.sessionStorage.length; i += 1) {
      const key = window.sessionStorage.key(i);
      if (key && key.startsWith(DRAFT_PREFIX)) keys.push(key);
    }
    for (const key of keys) window.sessionStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

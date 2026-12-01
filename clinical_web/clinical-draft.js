const keyFor = (user, assessment) => `swallowcare-final-v1:${user.id}:${assessment.session_id}:${assessment.recompute_version}`;

export function loadFinal(user, assessment) {
  try {
    return JSON.parse(sessionStorage.getItem(keyFor(user, assessment)));
  } catch {
    return null;
  }
}

export function storeFinal(user, assessment, report) {
  sessionStorage.setItem(keyFor(user, assessment), JSON.stringify(report));
}

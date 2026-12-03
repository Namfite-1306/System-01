export function clearAccountSession(storage, ownerId) {
  for (let i = storage.length - 1; i >= 0; i--) {
    const key = storage.key(i);
    if (key?.startsWith(`studio-draft:${ownerId}:`) || key === `studio-track:${ownerId}`)
      storage.removeItem(key);
  }
}

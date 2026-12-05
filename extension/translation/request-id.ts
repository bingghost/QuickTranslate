export function translationRequestId() {
  // Content scripts also run on HTTP pages, where randomUUID is unavailable.
  return crypto.getRandomValues(new Uint32Array(4)).join('-');
}

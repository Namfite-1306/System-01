// The server starts on HH:00. Recheck through HH:06 while its collection finishes.
export function nextHourlyRefreshDelay(clock = Date.now()) {
  const date = new Date(clock);
  const hour = Math.floor(clock / 3600000) * 3600000;
  const next = date.getUTCMinutes() < 6 ? (Math.floor(clock / 60000) + 1) * 60000 : hour + 3600000;
  return Math.max(1, next - clock);
}
export function startHourlyRefresh({
  refresh,
  active,
  clock = Date.now,
  schedule = setTimeout,
  cancel = clearTimeout,
  visibility = globalThis.document,
}) {
  let stopped = false,
    running = false,
    timer;
  async function update() {
    if (stopped || running || !active()) return;
    running = true;
    try {
      await refresh();
    } catch {
      /* Preserve the last successful view on transient errors. */
    } finally {
      running = false;
    }
  }
  function arm() {
    if (stopped) return;
    timer = schedule(async () => {
      await update();
      arm();
    }, nextHourlyRefreshDelay(clock()));
  }
  const wake = () => {
    if (!visibility?.hidden) void update();
  };
  visibility?.addEventListener('visibilitychange', wake);
  arm();
  return () => {
    stopped = true;
    cancel(timer);
    visibility?.removeEventListener('visibilitychange', wake);
  };
}

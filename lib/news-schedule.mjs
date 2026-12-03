// Fixed UTC+7, no daylight-saving transitions in Asia/Ho_Chi_Minh.
export function nextCollectionDelay(clock = Date.now()) {
  return 3600000 - (clock % 3600000);
}
export function nextNewsRun(settings, clock = Date.now(), inclusive = false) {
  if (!settings.receive_times?.length)
    return new Date(clock + (inclusive ? 0 : settings.interval_minutes * 60000)).toISOString();
  const offset = 7 * 3600000;
  const local = new Date(clock + offset);
  const midnight =
    Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - offset;
  for (let day = 0; day < 2; day++)
    for (const time of settings.receive_times) {
      const [hour, minute] = time.split(':').map(Number);
      const candidate = midnight + day * 86400000 + (hour * 60 + minute) * 60000;
      if (inclusive ? candidate >= clock : candidate > clock)
        return new Date(candidate).toISOString();
    }
  throw new Error('Không xác định được giờ nhận tiếp theo.');
}

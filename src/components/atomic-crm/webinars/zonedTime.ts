/** Convert a wall-clock date/time in an IANA zone to a UTC ISO instant. */

const pad = (n: number) => String(n).padStart(2, "0");

function partsInZone(instant: Date, timeZone: string) {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const bag: Record<string, string> = {};
  for (const part of fmt.formatToParts(instant)) {
    if (part.type !== "literal") bag[part.type] = part.value;
  }
  return {
    year: Number(bag.year),
    month: Number(bag.month),
    day: Number(bag.day),
    hour: Number(bag.hour),
    minute: Number(bag.minute),
    second: Number(bag.second),
  };
}

function offsetMs(instant: Date, timeZone: string): number {
  const p = partsInZone(instant, timeZone);
  const asUtc = Date.UTC(
    p.year,
    p.month - 1,
    p.day,
    p.hour,
    p.minute,
    p.second,
  );
  return asUtc - instant.getTime();
}

export function isValidTimeZone(timeZone: string): boolean {
  try {
    Intl.DateTimeFormat("en-US", { timeZone }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

export function zonedLocalToUtcIso(
  date: string,
  time: string,
  timeZone: string,
): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) {
    throw new Error("invalid date or time");
  }
  if (!isValidTimeZone(timeZone)) throw new Error("invalid timezone");
  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  const utcGuess = Date.UTC(year, month - 1, day, hour, minute, 0);
  let instant = utcGuess - offsetMs(new Date(utcGuess), timeZone);
  instant = utcGuess - offsetMs(new Date(instant), timeZone);
  const roundTrip = partsInZone(new Date(instant), timeZone);
  if (
    roundTrip.year !== year ||
    roundTrip.month !== month ||
    roundTrip.day !== day ||
    roundTrip.hour !== hour ||
    roundTrip.minute !== minute
  ) {
    throw new Error("that local time does not exist in this timezone");
  }
  return new Date(instant).toISOString();
}

export function utcIsoToZonedInputs(iso: string, timeZone: string) {
  const p = partsInZone(new Date(iso), timeZone);
  return {
    date: `${p.year}-${pad(p.month)}-${pad(p.day)}`,
    time: `${pad(p.hour)}:${pad(p.minute)}`,
  };
}

export function listTimeZones(): string[] {
  const supported = (
    Intl as typeof Intl & { supportedValuesOf?: (key: string) => string[] }
  ).supportedValuesOf;
  if (typeof supported === "function") {
    return supported.call(Intl, "timeZone");
  }
  return [
    "UTC",
    "America/New_York",
    "America/Chicago",
    "America/Denver",
    "America/Los_Angeles",
    "Asia/Jerusalem",
    "Europe/London",
  ];
}

const LAST_TZ_KEY = "crm.webinar.lastTimezone";

export function readLastTimezone(): string {
  try {
    const saved = localStorage.getItem(LAST_TZ_KEY);
    if (saved && isValidTimeZone(saved)) return saved;
  } catch {
    // ignore
  }
  const browser = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return isValidTimeZone(browser) ? browser : "America/New_York";
}

export function rememberTimezone(timeZone: string) {
  try {
    localStorage.setItem(LAST_TZ_KEY, timeZone);
  } catch {
    // ignore
  }
}

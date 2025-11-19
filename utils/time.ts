const TIMESTAMP_MS_THRESHOLD = 1_000_000_000_000;

/**
 * Converts a numeric timestamp (seconds or milliseconds) into a Date object.
 * Safely handles strings and missing values.
 */
export function parseTimestampToDate(value?: number | string | null): Date | null {
  if (value == null) {
    return null;
  }

  const parsed = Number(value);
  if (Number.isNaN(parsed)) {
    return null;
  }

  const timestampMs = parsed > TIMESTAMP_MS_THRESHOLD ? parsed : parsed * 1000;
  return new Date(timestampMs);
}

/**
 * Formats a timestamp into a localized date string ("MM/DD/YYYY" on en-US).
 * Returns `null` for invalid inputs so callers can guard easily.
 */
export function formatHumanDate(value?: number | string | null): string | null {
  const date = parseTimestampToDate(value);
  return date ? date.toLocaleDateString() : null;
}

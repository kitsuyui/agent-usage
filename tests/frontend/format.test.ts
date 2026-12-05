import { describe, expect, test } from "bun:test";
import { formatAxisTime, formatLocalDateTime } from "../../frontend/format.ts";

describe("local date formatting", () => {
  test("uses year-month-day and 24-hour time regardless of locale", () => {
    const time = new Date(2026, 11, 5, 9, 7).getTime();
    expect(formatLocalDateTime(time)).toBe("2026-12-05 09:07");
    expect(formatAxisTime(time)).toBe("2026-12-05 09:07");
  });

  test("shows a placeholder for invalid dates", () => {
    expect(formatLocalDateTime(Number.NaN)).toBe("—");
  });
});

import { describe, expect, it } from "vitest";
import { formatRelativeTime } from "./relativeTime";

describe("formatRelativeTime", () => {
  const now = new Date("2027-01-10T12:00:00.000Z");

  it("handles missing and invalid dates", () => {
    expect(formatRelativeTime(null, now)).toBe("");
    expect(formatRelativeTime(undefined, now)).toBe("");
    expect(formatRelativeTime("not-a-date", now)).toBe("");
  });

  it("formats recent timestamps compactly", () => {
    expect(formatRelativeTime("2027-01-10T11:59:30.000Z", now)).toBe(
      "just now",
    );
    expect(formatRelativeTime("2027-01-10T11:55:00.000Z", now)).toBe("5m ago");
    expect(formatRelativeTime("2027-01-10T09:00:00.000Z", now)).toBe("3h ago");
    expect(formatRelativeTime("2027-01-08T12:00:00.000Z", now)).toBe("2d ago");
  });

  it("treats future timestamps as just now", () => {
    expect(formatRelativeTime("2027-01-10T13:00:00.000Z", now)).toBe(
      "just now",
    );
  });

  it("falls back to the locale date after seven days", () => {
    const old = "2027-01-01T12:00:00.000Z";
    expect(formatRelativeTime(old, now)).toBe(new Date(old).toLocaleString());
  });
});

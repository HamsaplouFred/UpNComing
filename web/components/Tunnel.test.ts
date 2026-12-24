import { describe, expect, test } from "bun:test";
import { ringWindow } from "./Tunnel";

describe("ringWindow", () => {
  test("limits mobile initial render to 4 visible rings and skips off-screen ring 0", () => {
    // At fly=0, eyeZ = START - PERSPECTIVE = -340.
    expect(ringWindow(-340, 0, 10, true)).toEqual({ start: 1, end: 4 });
  });

  test("caps desktop initial render to 7 rings", () => {
    expect(ringWindow(-340, 0, 10, false)).toEqual({ start: 0, end: 6 });
    expect(ringWindow(-340, 0, 30, false)).toEqual({ start: 0, end: 6 });
  });

  test("slides window forward as camera flies and keeps last 3 rings through landing", () => {
    expect(ringWindow(900, 0, 10, true)).toEqual({ start: 5, end: 8 });
    // At bottom of flight (fly=1, land=0) and landed (land=1): last 3 rings stay mounted.
    expect(ringWindow(2175, 0, 10, true)).toEqual({ start: 7, end: 9 });
    expect(ringWindow(2175, 1, 10, true)).toEqual({ start: 7, end: 9 });
    expect(ringWindow(2175, 1, 10, false)).toEqual({ start: 7, end: 9 });
  });

  test("handles small project counts safely", () => {
    expect(ringWindow(-340, 0, 0, true)).toEqual({ start: 0, end: -1 });
    expect(ringWindow(-340, 0, 2, true)).toEqual({ start: 0, end: 1 });
  });
});

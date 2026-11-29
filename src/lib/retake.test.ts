import { describe, it, expect } from "vitest";
import { retakeMessage } from "./retake";

describe("تنبيه المحاولة الإضافية", () => {
  it("يذكر رقم المحاولة والمجموع", () => {
    const m = retakeMessage({ attempt: 2, maxAttempts: 3 }, false);
    expect(m).toContain("رقم 2 من 3");
    expect(m).not.toContain("الأخيرة");
    expect(m).not.toContain("المؤقّت");
  });

  it("ينبّه أنها الأخيرة وأنّ المؤقّت يعمل فوراً", () => {
    const m = retakeMessage({ attempt: 3, maxAttempts: 3 }, true);
    expect(m).toContain("الأخيرة");
    expect(m).toContain("المؤقّت");
  });
});

import { describe, it, expect } from "vitest";
import { renumberPlan } from "./attemptNumbers";

const s = (id: string, day: number, attemptNumber: number) => ({
  id,
  startedAt: new Date(Date.UTC(2026, 11, day)),
  attemptNumber,
});

describe("إعادة ترقيم المحاولات بعد الحذف", () => {
  it("حذف الأولى من اثنتين: الثانية تصير 1", () => {
    expect(renumberPlan([s("a", 1, 1), s("b", 2, 2)], ["a"])).toEqual([{ id: "b", attemptNumber: 1 }]);
  });

  it("حذف الأخيرة لا يغيّر شيئاً", () => {
    expect(renumberPlan([s("a", 1, 1), s("b", 2, 2)], ["b"])).toEqual([]);
  });

  it("حذف الوسطى من ثلاث: الثالثة تصير 2", () => {
    expect(renumberPlan([s("a", 1, 1), s("b", 2, 2), s("c", 3, 3)], ["b"])).toEqual([{ id: "c", attemptNumber: 2 }]);
  });

  it("يرتّب بالبدء لا بترتيب الإدخال، ويُصلح أرقاماً مكرّرة قديمة", () => {
    expect(renumberPlan([s("c", 3, 2), s("a", 1, 1), s("b", 2, 2)], [])).toEqual([{ id: "c", attemptNumber: 3 }]);
  });

  it("حذف الكل لا يترك شيئاً لإعادة ترقيمه", () => {
    expect(renumberPlan([s("a", 1, 1), s("b", 2, 2)], ["a", "b"])).toEqual([]);
  });
});

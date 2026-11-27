import { describe, it, expect } from "vitest";
import {
  canonicalStudentCode,
  linkKey,
  parseLinkKey,
  parseLinkRecord,
  isLive,
  PENDING_TTL_MS,
  REJECT_COOLDOWN_MS,
} from "./linkRequestShared";

describe("رمز الطالب الذي يكتبه المدرّس", () => {
  it("يوحّد الصيغ المرنة", () => {
    for (const v of ["S-1002", "s1002", "S 1002", "1002", "S-١٠٠٢", "  s_1002 "]) {
      expect(canonicalStudentCode(v)).toBe("S-1002");
    }
  });

  it("يرفض ما ليس رمز طالب", () => {
    for (const v of ["", "T-1002", "أحمد", "S-1002:x", "S-", "a@b.com"]) {
      expect(canonicalStudentCode(v)).toBeNull();
    }
  });
});

describe("مفتاح الطلب", () => {
  it("يذهب ويعود", () => {
    const key = linkKey("S-1002", "teach-1", "sub-1");
    expect(parseLinkKey(key)).toEqual({ code: "S-1002", teacherId: "teach-1", subjectId: "sub-1" });
  });

  it("بادئة رمز لا تلتقط رمزاً أطول", () => {
    expect(linkKey("S-1002", "t", "s").startsWith("linkreq:S-100:")).toBe(false);
  });

  it("يرفض مفتاحاً غريباً", () => {
    expect(parseLinkKey("enrich-req:1")).toBeNull();
    expect(parseLinkKey("linkreq:S-1:t")).toBeNull();
    expect(parseLinkKey("linkreq::t:s")).toBeNull();
  });
});

describe("سجلّ الطلب وصلاحيته", () => {
  const now = Date.UTC(2026, 10, 28);
  const rec = (status: string, ageMs: number) =>
    parseLinkRecord(
      JSON.stringify({ studentId: "x", groupName: "", status, at: new Date(now - ageMs).toISOString() })
    )!;

  it("يقرأ السجلّ ويطبّع المجموعة الفارغة", () => {
    expect(rec("pending", 0)).toMatchObject({ studentId: "x", groupName: null, status: "pending" });
  });

  it("يرفض القيم التالفة", () => {
    expect(parseLinkRecord("x")).toBeNull();
    expect(parseLinkRecord('{"status":"done","at":"2026-01-01"}')).toBeNull();
    expect(parseLinkRecord('{"status":"pending","at":"?"}')).toBeNull();
  });

  it("المعلّق يسقط بعد أسبوعين والمرفوض بعد أسبوع", () => {
    expect(isLive(rec("pending", PENDING_TTL_MS - 1000), now)).toBe(true);
    expect(isLive(rec("pending", PENDING_TTL_MS + 1000), now)).toBe(false);
    expect(isLive(rec("rejected", REJECT_COOLDOWN_MS - 1000), now)).toBe(true);
    expect(isLive(rec("rejected", REJECT_COOLDOWN_MS + 1000), now)).toBe(false);
  });
});

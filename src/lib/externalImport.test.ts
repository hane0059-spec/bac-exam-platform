// src/lib/externalImport.test.ts
import { describe, expect, it } from "vitest";
import { TEMPLATE_HEADERS, rowStudentCode, validateRow } from "@/lib/externalImport";

describe("عمود «رمز الطالب» في الاستيراد", () => {
  it("هو آخر عمود في القالب (القوالب القديمة تبقى صالحة)", () => {
    expect(TEMPLATE_HEADERS[12]).toBe("رمز الطالب");
    expect(TEMPLATE_HEADERS).toHaveLength(13);
  });

  it("يقرأ الرمز ويُسقِط محارف الاتجاه الخفيّة والفراغات", () => {
    const cells = Array(13).fill("");
    cells[12] = "‏ S-1002 ‎";
    expect(rowStudentCode(cells)).toBe("S-1002");
  });

  it("سطر قديم من 12 عموداً أو بلا رمز ⇒ لا رمز", () => {
    expect(rowStudentCode(Array(12).fill(""))).toBe("");
    expect(rowStudentCode(Array(13).fill(""))).toBe("");
  });

  it("الأعمدة الاثنا عشر الأولى لم تتغيّر (التحقّق من الاسم لسطر بلا رمز)", () => {
    const cells = Array(13).fill("");
    expect(validateRow(cells)).toEqual({ ok: false, reason: "الاسم الأول مفقود" });
    cells.splice(0, 5, "علي", "الجديد", "أحمد", "", "ذكر");
    expect(validateRow(cells).ok).toBe(true);
  });
});

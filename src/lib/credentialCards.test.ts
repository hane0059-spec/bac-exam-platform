import { describe, it, expect } from "vitest";
import {
  buildCredentialCardsHtml,
  chunkCards,
  escapeHtml,
  sortByGroup,
  CARDS_PER_PAGE,
  type CredentialCard,
} from "./credentialCards";

const mk = (n: number, group?: string): CredentialCard => ({
  name: `طالب ${n}`,
  studentCode: `S-${1000 + n}`,
  password: `PW${n}`,
  group,
});
const opts = { brandName: "إتقان", loginUrl: "https://www.itqanexam.com/login?role=STUDENT" };

describe("credentialCards", () => {
  it("يقسّم 8 بطاقات في كل صفحة", () => {
    expect(CARDS_PER_PAGE).toBe(8);
    const pages = chunkCards(Array.from({ length: 19 }, (_, i) => i));
    expect(pages.map((p) => p.length)).toEqual([8, 8, 3]);
  });

  it("يهرب HTML في الأسماء (لا حقن)", () => {
    expect(escapeHtml(`<img src=x onerror="a">&'`)).toBe(
      "&lt;img src=x onerror=&quot;a&quot;&gt;&amp;&#39;"
    );
    const html = buildCredentialCardsHtml([{ ...mk(1), name: "<script>alert(1)</script>" }], opts);
    expect(html).not.toContain("<script>alert");
    expect(html).toContain("&lt;script&gt;");
  });

  it("يرتّب حسب المجموعة ويضع بلا مجموعة أخيراً ويحفظ ترتيب الملف داخلها", () => {
    const sorted = sortByGroup([mk(1), mk(2, "ب"), mk(3, "أ"), mk(4, "ب"), mk(5, "أ")]);
    expect(sorted.map((c) => c.name)).toEqual(["طالب 3", "طالب 5", "طالب 2", "طالب 4", "طالب 1"]);
  });

  it("ينتج صفحات بعدد صحيح وQR وبيانات الدخول ورابطاً بلا بروتوكول", () => {
    const html = buildCredentialCardsHtml(Array.from({ length: 9 }, (_, i) => mk(i + 1)), opts);
    expect((html.match(/class="page"/g) ?? []).length).toBe(2);
    expect((html.match(/class="card"/g) ?? []).length).toBe(9);
    expect(html).toContain("صفحة 2 من 2");
    expect(html).toContain("<symbol id=\"qr\"");
    expect((html.match(/<use /g) ?? []).length).toBe(9);
    expect(html.length).toBeLessThan(60000);
    expect(html).toContain("S-1001");
    expect(html).toContain("PW9");
    expect(html).toContain("www.itqanexam.com");
    expect(html).not.toContain(">https://");
    expect(html).toContain("كلمة السرّ مؤقّتة");
    expect(html).toContain("ستُطلب منك كلمة سرّ جديدة عند أول دخول");
  });

  it("يعرض الصفّ على كل بطاقة ويرتّب بالصفّ ثم المجموعة", () => {
    const withGrade = (n: number, grade?: string, group?: string): CredentialCard => ({
      ...mk(n, group),
      grade,
    });
    const sorted = sortByGroup([
      withGrade(1, "العاشر", "النجم"),
      withGrade(2, "التاسع", "النجم"),
      withGrade(3, undefined, "النجم"),
      withGrade(4, "التاسع", undefined),
      withGrade(5, "التاسع", "الشمس"),
    ]);
    expect(sorted.map((c) => c.name)).toEqual(["طالب 5", "طالب 2", "طالب 4", "طالب 1", "طالب 3"]);
    const html = buildCredentialCardsHtml([withGrade(7, "الصف التاسع", "النجم")], opts);
    expect(html).toContain("<strong>الصف التاسع</strong> · النجم");
  });

  it("ينوّه لمرونة الرمز وعدم حساسية الأحرف", () => {
    const html = buildCredentialCardsHtml([mk(6)], opts);
    expect(html).toContain("لا فرق بين الأحرف الكبيرة والصغيرة");
    expect(html).toContain("يكفي كتابة رقم الرمز (مثل 1006)");
  });

  it("بطاقة المدرّس: عنوان ورمز المدرّس وتنبيه حسّاسية الأحرف، وبلا نصّ الطالب", () => {
    const html = buildCredentialCardsHtml(
      [{ name: "مدرّس تجريبي", studentCode: "T-12", password: "abcDE23xyz" }],
      { ...opts, loginUrl: "https://www.itqanexam.com/login?role=TEACHER", role: "TEACHER", teacherName: "الإدارة العامّة" }
    );
    expect(html).toContain("بطاقة دخول مدرّس");
    expect(html).toContain("رمز المدرّس");
    expect(html).toContain("T-12");
    expect(html).toContain("حسّاسة لحالة الأحرف");
    expect(html).toContain("الإدارة: الإدارة العامّة");
    expect(html).not.toContain("رمز الطالب");
    expect(html).not.toContain("لا فرق بين الأحرف الكبيرة والصغيرة");
  });

  it("بطاقة وليّ الأمر: «اسم الدخول» وتسمية الابن، وبلا نصّ الطالب أو المدرّس", () => {
    const html = buildCredentialCardsHtml(
      [{ name: "أبو أحمد", studentCode: "أبو أحمد", password: "k7m2q9xe", group: "وليّ أمر علي" }],
      { ...opts, loginUrl: "https://www.itqanexam.com/login?role=PARENT", role: "PARENT", teacherName: "أ. سامي" }
    );
    expect(html).toContain("اسم الدخول");
    expect(html).toContain("وليّ أمر علي");
    expect(html).toContain("بطاقات دخول أولياء الأمور");
    expect(html).toContain("المدرّس: أ. سامي");
    expect(html).toContain("حسّاسة لحالة الأحرف");
    expect(html).not.toContain("رمز الطالب");
    expect(html).not.toContain("رمز المدرّس");
    expect(html).not.toContain("لا فرق بين الأحرف الكبيرة والصغيرة");
  });
});

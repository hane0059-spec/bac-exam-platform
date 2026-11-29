import { describe, it, expect } from "vitest";
import {
  regradeAnswer,
  buildNewKey,
  sameKey,
  renamedRights,
  autoFraction,
  type AnswerKey,
  type StoredAnswer,
} from "./answerKey";

const key = (over: Partial<AnswerKey>): AnswerKey => ({
  type: "MULTIPLE_CHOICE",
  options: [],
  acceptedAnswers: [],
  pairs: [],
  mathAnswer: false,
  ...over,
});
const opt = (id: string, orderNum: number, isCorrect = false, content = id) => ({ id, orderNum, isCorrect, content });
const ans = (over: Partial<StoredAnswer>): StoredAnswer => ({
  selectedIds: [],
  textAnswer: null,
  isCorrect: false,
  scoreEarned: 0,
  needsReview: false,
  ...over,
});
const built = (r: ReturnType<typeof buildNewKey>) => {
  if ("error" in r) throw new Error(r.error);
  return r.key;
};

describe("اختيار من متعدد", () => {
  const old = key({ options: [opt("a", 0, true), opt("b", 1)] });
  const fixed = key({ options: [opt("a", 0), opt("b", 1, true)] });

  it("تغيير الخيار الصحيح يقلب الدرجتين", () => {
    expect(regradeAnswer(old, fixed, ans({ selectedIds: ["b"] }), 2)).toMatchObject({ isCorrect: true, scoreEarned: 2 });
    expect(regradeAnswer(old, fixed, ans({ selectedIds: ["a"], isCorrect: true, scoreEarned: 2 }), 2)).toMatchObject({
      isCorrect: false,
      scoreEarned: 0,
    });
  });

  it("إصلاح إملائي فقط لا يغيّر درجة", () => {
    const typo = key({ options: [opt("a", 0, true, "نواة"), opt("b", 1)] });
    expect(sameKey(old, typo)).toBe(false);
    expect(regradeAnswer(old, typo, ans({ selectedIds: ["a"], isCorrect: true, scoreEarned: 2 }), 2)).toBeNull();
  });

  it("البنية محفوظة: لا إضافة ولا حذف ولا معرّف غريب", () => {
    const sub = (options: { id?: string; content: string; isCorrect: boolean }[]) =>
      buildNewKey(old, { options, acceptedAnswers: [], matchingPairs: [], mathAnswer: false });
    expect("error" in sub([{ id: "a", content: "a", isCorrect: true }])).toBe(true);
    expect("error" in sub([{ id: "a", content: "a", isCorrect: true }, { id: "z", content: "z", isCorrect: false }])).toBe(true);
    expect("error" in sub([{ id: "a", content: "a", isCorrect: true }, { id: "a", content: "a", isCorrect: false }])).toBe(true);
    expect("error" in sub([{ content: "a", isCorrect: true }, { content: "b", isCorrect: false }])).toBe(true);
  });
});

describe("الترتيب", () => {
  const old = key({ type: "ORDER", options: [opt("a", 0), opt("b", 1), opt("c", 2)] });
  const swapped = built(
    buildNewKey(old, {
      options: [
        { id: "b", content: "العصبون الواصل", isCorrect: false },
        { id: "a", content: "a", isCorrect: false },
        { id: "c", content: "c", isCorrect: false },
      ],
      acceptedAnswers: [],
      matchingPairs: [],
      mathAnswer: false,
    })
  );

  it("الترتيب الجديد يحتفظ بالمعرّفات ويعيد التصحيح", () => {
    expect(swapped.options.map((o) => o.id)).toEqual(["b", "a", "c"]);
    expect(swapped.options.map((o) => o.orderNum)).toEqual([0, 1, 2]);
    expect(regradeAnswer(old, swapped, ans({ textAnswer: "b,a,c" }), 1)).toMatchObject({ isCorrect: true, scoreEarned: 1 });
    expect(regradeAnswer(old, swapped, ans({ textAnswer: "a,b,c", isCorrect: true, scoreEarned: 1 }), 1)).toMatchObject({
      isCorrect: false,
    });
  });
});

describe("القصيرة والفراغات: تصحيح المدرّس لا يُمَسّ", () => {
  const old = key({ type: "SHORT_ANSWER", acceptedAnswers: ["نخاع"] });
  const fixed = key({ type: "SHORT_ANSWER", acceptedAnswers: ["عصبون واصل"] });

  it("المصحَّحة يدوياً تبقى", () => {
    expect(regradeAnswer(old, fixed, ans({ textAnswer: "عصبون واصل" }), 2)).toBe("manual");
  });

  it("المعلَّقة يتحدّث اقتراحها وتبقى للمدرّس", () => {
    expect(regradeAnswer(old, fixed, ans({ textAnswer: "عصبون واصل", needsReview: true }), 2)).toMatchObject({
      isCorrect: true,
      scoreEarned: 2,
      needsReview: true,
    });
  });

  const fill = (a: string) => key({ type: "FILL_BLANK", options: [opt("x", 0, false, a), opt("y", 1, false, "عضلة")] });

  it("فراغ معلَّق يُعتمد إن صار صحيحاً كلّه، وبجزئية إن لا", () => {
    const answer = ans({ textAnswer: '["عصبون واصل","عضلة"]', needsReview: true, scoreEarned: 1 });
    expect(regradeAnswer(fill("نخاع"), fill("نخاع | عصبون واصل"), answer, 2)).toMatchObject({
      isCorrect: true,
      scoreEarned: 2,
      needsReview: false,
    });
    expect(regradeAnswer(fill("نخاع"), fill("غيره"), answer, 2)).toBeNull();
  });

  it("المعتمَد آلياً يُعاد، وما أعطاه المدرّس يبقى", () => {
    const auto = ans({ textAnswer: '["نخاع","عضلة"]', isCorrect: true, scoreEarned: 2 });
    expect(regradeAnswer(fill("نخاع"), fill("عصبون"), auto, 2)).toMatchObject({ scoreEarned: 1, needsReview: false });
    const byTeacher = ans({ textAnswer: '["شيء","عضلة"]', isCorrect: true, scoreEarned: 2 });
    expect(regradeAnswer(fill("نخاع"), fill("عصبون"), byTeacher, 2)).toBe("manual");
  });
});

describe("المطابقة والحساب", () => {
  const m = (r1: string, r2: string) => key({ type: "MATCHING", pairs: [{ left: "س", right: r1 }, { left: "ص", right: r2 }] });

  it("إصلاح إملائي ينقل إجابات الطلاب فلا تتغيّر الدرجة", () => {
    const answer = ans({ textAnswer: '["واحد","اثنان"]', isCorrect: true, scoreEarned: 2 });
    const r = regradeAnswer(m("واحد", "اثنان"), m("الواحد", "اثنان"), answer, 2);
    expect(r).toMatchObject({ isCorrect: true, scoreEarned: 2, textAnswer: '["الواحد","اثنان"]' });
  });

  it("تبديل الأزواج ليس إعادة تسمية", () => {
    expect(renamedRights(m("1", "2").pairs, m("2", "1").pairs).size).toBe(0);
    const answer = ans({ textAnswer: '["1","2"]', isCorrect: true, scoreEarned: 2 });
    expect(regradeAnswer(m("1", "2"), m("2", "1"), answer, 2)).toMatchObject({ scoreEarned: 0 });
  });

  it("الحساب: قيمة جديدة", () => {
    const k = (v: string) => key({ type: "CALCULATION", acceptedAnswers: [v] });
    expect(autoFraction(k("5"), { selectedIds: [], textAnswer: "٥" })).toBe(1);
    expect(regradeAnswer(k("4"), k("5"), ans({ textAnswer: "5" }), 3)).toMatchObject({ isCorrect: true, scoreEarned: 3 });
  });
});

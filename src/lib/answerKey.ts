// src/lib/answerKey.ts
// «تصحيح مفتاح الإجابة» لسؤال أجاب عنه طلاب: دوال نقيّة تعيد تصحيح الإجابة المخزَّنة بالمفتاح الجديد.
// قواعد التصحيح هنا **مطابقة** لمسار الإجابة (`/api/student/sessions/[id]/answer`).
import {
  gradeOptionAnswer,
  gradeShortAnswer,
  gradeOrderAnswer,
  gradeFillBlank,
  parseBlankAnswers,
  gradeMatching,
} from "@/lib/grading";
import { gradeCalculationLatex, gradeMathShortAnswer } from "@/lib/mathEval";

export interface KeyOption {
  id: string;
  content: string;
  isCorrect: boolean;
  orderNum: number;
}

export interface AnswerKey {
  type: string;
  /** مرتّبة بـorderNum. */
  options: KeyOption[];
  acceptedAnswers: string[];
  /** أزواج المطابقة بترتيبها. */
  pairs: { left: string; right: string }[];
  mathAnswer: boolean;
}

export interface StoredAnswer {
  selectedIds: string[];
  textAnswer: string | null;
  isCorrect: boolean;
  scoreEarned: number;
  needsReview: boolean;
}

export interface Regraded {
  isCorrect: boolean;
  scoreEarned: number;
  needsReview: boolean;
  textAnswer: string | null;
}

function parseList(text: string | null): string[] {
  try {
    const a = JSON.parse(text ?? "[]");
    return Array.isArray(a) ? a.map((x) => (typeof x === "string" ? x : "")) : [];
  } catch {
    return [];
  }
}

/** نسبة الصواب (0..1) لإجابة مخزَّنة وفق مفتاح. */
export function autoFraction(key: AnswerKey, a: Pick<StoredAnswer, "selectedIds" | "textAnswer">): number {
  const ordered = [...key.options].sort((x, y) => x.orderNum - y.orderNum);
  switch (key.type) {
    case "MULTIPLE_CHOICE":
    case "TRUE_FALSE":
      return gradeOptionAnswer(ordered.filter((o) => o.isCorrect).map((o) => o.id), a.selectedIds) ? 1 : 0;
    case "ORDER": {
      const correct = ordered.map((o) => o.id);
      const mine = (a.textAnswer ?? "").split(",").filter(Boolean);
      const permutation = mine.length === correct.length && new Set(mine).size === correct.length;
      return permutation && gradeOrderAnswer(correct, mine) ? 1 : 0;
    }
    case "SHORT_ANSWER": {
      const text = a.textAnswer ?? "";
      if (gradeShortAnswer(key.acceptedAnswers, text)) return 1;
      return key.mathAnswer && gradeMathShortAnswer(key.acceptedAnswers, text) ? 1 : 0;
    }
    case "CALCULATION":
      return gradeCalculationLatex(key.acceptedAnswers, a.textAnswer ?? "") ? 1 : 0;
    case "MATCHING": {
      const { correctCount, total } = gradeMatching(key.pairs.map((p) => p.right), parseList(a.textAnswer));
      return total > 0 ? correctCount / total : 0;
    }
    case "FILL_BLANK":
    case "DIAGRAM_LABEL": {
      const { correctCount, total } = gradeFillBlank(
        ordered.map((o) => parseBlankAnswers(o.content)),
        parseList(a.textAnswer)
      );
      return total > 0 ? correctCount / total : 0;
    }
    default:
      return 0;
  }
}

/**
 * إعادة تسمية نصوص المطابقة اليمنى (إصلاح خطأ إملائي): إجابات الطلاب تخزّن النصّ نفسه فتُنقَل للاسم الجديد.
 * إعادة التوزيع (تبديل الأزواج) ليست تسمية: النصّ ما زال موجوداً.
 */
export function renamedRights(
  oldPairs: readonly { right: string }[],
  newPairs: readonly { right: string }[]
): Map<string, string> {
  const before = new Set(oldPairs.map((p) => p.right));
  const after = new Set(newPairs.map((p) => p.right));
  const map = new Map<string, string>();
  oldPairs.forEach((p, i) => {
    const next = newPairs[i]?.right;
    if (next != null && !after.has(p.right) && !before.has(next)) map.set(p.right, next);
  });
  return map;
}

/**
 * يعيد تصحيح إجابة. يعيد `"manual"` إن كان المدرّس قد صحّحها بيده (لا تُمَسّ)، و`null` إن لم يتغيّر شيء.
 */
export function regradeAnswer(
  oldKey: AnswerKey,
  newKey: AnswerKey,
  answer: StoredAnswer,
  points: number
): Regraded | "manual" | null {
  const type = newKey.type;
  if (type === "ESSAY") return null;
  const blanks = type === "FILL_BLANK" || type === "DIAGRAM_LABEL";

  // القصيرة: كل ما خرج من «بانتظار المراجعة» قرّره المدرّس. الفراغات: المعتمَد آلياً هو الصحيح كاملاً فقط.
  if (!answer.needsReview) {
    if (type === "SHORT_ANSWER") return "manual";
    if (blanks && !(answer.isCorrect && autoFraction(oldKey, answer) === 1)) return "manual";
  }

  let textAnswer = answer.textAnswer;
  if (type === "MATCHING") {
    const rename = renamedRights(oldKey.pairs, newKey.pairs);
    const list = parseList(textAnswer);
    if (list.some((v) => rename.has(v))) textAnswer = JSON.stringify(list.map((v) => rename.get(v) ?? v));
  }

  const fraction = autoFraction(newKey, { selectedIds: answer.selectedIds, textAnswer });
  const isCorrect = fraction === 1;
  const scoreEarned = Math.round(points * fraction * 100) / 100;
  // القصيرة المعلَّقة تبقى للمدرّس. الفراغات المعلَّقة تُعتمد إن صارت صحيحة كلّها.
  const needsReview =
    type === "SHORT_ANSWER" ? answer.needsReview : blanks ? answer.needsReview && !isCorrect : false;

  const same =
    isCorrect === answer.isCorrect &&
    Math.abs(scoreEarned - answer.scoreEarned) < 0.005 &&
    needsReview === answer.needsReview &&
    textAnswer === answer.textAnswer;
  return same ? null : { isCorrect, scoreEarned, needsReview, textAnswer };
}

/** هل تغيّر شيء في المفتاح أو نصوصه؟ */
export function sameKey(a: AnswerKey, b: AnswerKey): boolean {
  const flat = (k: AnswerKey) =>
    JSON.stringify([
      [...k.options].sort((x, y) => x.orderNum - y.orderNum).map((o) => [o.id, o.content, o.isCorrect]),
      k.acceptedAnswers,
      k.pairs.map((p) => [p.left, p.right]),
      k.mathAnswer,
    ]);
  return flat(a) === flat(b);
}

export interface SubmittedKey {
  options: { id?: string; content: string; isCorrect: boolean }[];
  acceptedAnswers: string[];
  matchingPairs: { left: string; right: string }[];
  mathAnswer: boolean;
}

/**
 * يبني المفتاح الجديد من المُرسَل **دون تغيير البنية**: لا إضافة ولا حذف، ومعرّفات الخيارات تبقى (إجابات الطلاب
 * تشير إليها). يعيد رسالة خطأ إن اختلفت البنية.
 */
export function buildNewKey(old: AnswerKey, next: SubmittedKey): { key: AnswerKey } | { error: string } {
  const type = old.type;
  const locked = "أجاب طلاب عن هذا السؤال: لا يمكن إضافة عناصر أو حذفها، بل تعديلها فقط.";
  const base: AnswerKey = { ...old, mathAnswer: next.mathAnswer };
  const ordered = [...old.options].sort((x, y) => x.orderNum - y.orderNum);

  if (type === "ESSAY") return { key: old };
  if (type === "SHORT_ANSWER" || type === "CALCULATION") {
    return { key: { ...base, acceptedAnswers: next.acceptedAnswers } };
  }
  if (type === "MATCHING") {
    if (next.matchingPairs.length !== old.pairs.length) return { error: locked };
    return { key: { ...base, pairs: next.matchingPairs.map((p) => ({ left: p.left, right: p.right })) } };
  }
  if (next.options.length !== ordered.length) return { error: locked };
  if (type === "TRUE_FALSE") {
    // نصّا «صح/خطأ» لا يتغيّران؛ المتغيّر هو الصحيح منهما (بالموضع).
    return { key: { ...base, options: ordered.map((o, i) => ({ ...o, isCorrect: next.options[i].isCorrect })) } };
  }
  if (type === "FILL_BLANK" || type === "DIAGRAM_LABEL") {
    return { key: { ...base, options: ordered.map((o, i) => ({ ...o, content: next.options[i].content })) } };
  }
  // اختيار من متعدد / ترتيب: المطابقة بالمعرّف.
  const byId = new Map(ordered.map((o) => [o.id, o]));
  const seen = new Set<string>();
  const options: KeyOption[] = [];
  for (let i = 0; i < next.options.length; i++) {
    const n = next.options[i];
    const prior = n.id ? byId.get(n.id) : undefined;
    if (!prior || seen.has(prior.id)) return { error: "تعذّر التعرّف على الخيارات — أعد تحميل الصفحة ثم حاول." };
    seen.add(prior.id);
    options.push({
      id: prior.id,
      content: n.content,
      isCorrect: type === "ORDER" ? false : n.isCorrect,
      orderNum: type === "ORDER" ? ordered[i].orderNum : prior.orderNum,
    });
  }
  return { key: { ...base, options: options.sort((x, y) => x.orderNum - y.orderNum) } };
}

"use client";
// src/components/teacher/QuestionForm.tsx
// نموذج إنشاء/تعديل سؤال: اختيار من متعدد / صح-خطأ / إجابة قصيرة.
import type { KeyImpact } from "@/lib/answerKeyApply";
import { keyImpactMessage } from "@/lib/keyImpactMessage";
import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useUnsavedGuard } from "@/lib/backGuard";
import { emptyPlaceholderPaths } from "@/lib/mathliveTex";
import { countBlanks } from "@/lib/grading";
import ImageUploadField from "@/components/ImageUploadField";
import MathText from "@/components/MathText";
import MathTextInput from "@/components/math/MathTextInput";
import { subjectLayout } from "@/components/math/keyboards";
import type { CustomKeyboard } from "@/components/math/symbolBank";
import { isMathAnswer, withMathAnswerTag } from "@/lib/mathAnswer";
import { announceQuestionUpdate } from "@/lib/questionSync";

type QType =
  | "MULTIPLE_CHOICE"
  | "TRUE_FALSE"
  | "SHORT_ANSWER"
  | "ESSAY"
  | "ORDER"
  | "FILL_BLANK"
  | "MATCHING"
  | "CALCULATION"
  | "DIAGRAM_LABEL";

interface Concept {
  id: string;
  title: string;
}
interface Chapter {
  id: string;
  title: string;
  concepts: Concept[];
}
export interface SubjectOption {
  id: string;
  name: string;
  chapters: Chapter[];
}
export interface QuestionInitial {
  type: QType;
  subjectId: string;
  chapterId: string | null;
  conceptId: string | null;
  content: string;
  difficulty: "EASY" | "MEDIUM" | "HARD" | "EXPERT";
  points: number;
  explanation: string;
  tags: string[];
  acceptedAnswers: string[];
  options: { id?: string; content: string; isCorrect: boolean }[];
  matchingPairs: { left: string; right: string }[];
  imageId?: string | null;
  used: boolean;
}

const DIFFICULTIES = [
  { v: "EASY", label: "سهل" },
  { v: "MEDIUM", label: "متوسط" },
  { v: "HARD", label: "صعب" },
  { v: "EXPERT", label: "متقدّم" },
] as const;

const TF_OPTIONS = ["صح", "خطأ"];

// يُلحق فاصل المرادفات « | » بقيمة الحقل (دون أن يبحث المدرّس عنه في لوحة المفاتيح).
function appendSep(x: string): string {
  const t = (x ?? "").replace(/\s+$/, "");
  if (t === "") return "";
  return t.endsWith("|") ? `${t} ` : `${t} | `;
}

function emptyMcq() {
  return [
    { content: "", isCorrect: true },
    { content: "", isCorrect: false },
  ];
}

export default function QuestionForm({
  mode,
  questionId,
  subjects,
  initial,
  customKeyboard,
  inBank = true,
  onCreated,
}: {
  mode: "create" | "edit";
  questionId?: string;
  subjects: SubjectOption[];
  initial?: QuestionInitial;
  customKeyboard?: CustomKeyboard;
  // التأليف الفوريّ داخل باني الاختبار: السؤال خارج البنك + ردّ نداء بدل التنقّل.
  inBank?: boolean;
  onCreated?: (q: {
    id: string;
    content: string;
    type: string;
    points: number;
  }) => void;
}) {
  const router = useRouter();
  const locked = mode === "edit" && initial?.used === true;

  const [type, setType] = useState<QType>(initial?.type ?? "MULTIPLE_CHOICE");
  const [subjectId, setSubjectId] = useState(
    initial?.subjectId ?? subjects[0]?.id ?? ""
  );
  const [chapterId, setChapterId] = useState(initial?.chapterId ?? "");
  const [conceptId, setConceptId] = useState(initial?.conceptId ?? "");
  const [content, setContent] = useState(initial?.content ?? "");
  const [difficulty, setDifficulty] = useState(initial?.difficulty ?? "MEDIUM");
  const [points, setPoints] = useState(initial?.points ?? 1);
  const [explanation, setExplanation] = useState(initial?.explanation ?? "");
  const [tags, setTags] = useState(initial?.tags.join("، ") ?? "");
  // إجابة قصيرة رياضية (لوحة معادلات + تكافؤ رمزي) — للمواد العلمية.
  const [mathAnswer, setMathAnswer] = useState(isMathAnswer(initial?.tags));

  const [options, setOptions] = useState<{ id?: string; content: string; isCorrect: boolean }[]>(
    initial && initial.type !== "SHORT_ANSWER" && initial.options.length
      ? initial.options
      : emptyMcq()
  );
  const [tfCorrect, setTfCorrect] = useState(
    initial?.type === "TRUE_FALSE"
      ? initial.options.findIndex((o) => o.isCorrect)
      : 0
  );
  const [acceptedAnswers, setAcceptedAnswers] = useState<string[]>(
    initial?.acceptedAnswers.length ? initial.acceptedAnswers : [""]
  );
  // ملء الفراغات: لكل فراغ سلسلةُ إجاباته المقبولة مفصولةً بـ | (مخزّنة كـ option.content).
  const [fillBlanks, setFillBlanks] = useState<string[]>(
    initial?.type === "FILL_BLANK"
      ? initial.options.map((o) => o.content)
      : []
  );
  // المطابقة: أزواج (أيسر ↔ أيمن).
  const [pairs, setPairs] = useState<{ left: string; right: string }[]>(
    initial?.type === "MATCHING" && initial.matchingPairs.length
      ? initial.matchingPairs
      : [
          { left: "", right: "" },
          { left: "", right: "" },
        ]
  );
  // الحساب: القيمة الصحيحة + هامش الخطأ (acceptedAnswers = [القيمة, الهامش؟]).
  const [calcValue, setCalcValue] = useState(
    initial?.type === "CALCULATION" ? initial.acceptedAnswers[0] ?? "" : ""
  );
  const [calcTolerance, setCalcTolerance] = useState(
    initial?.type === "CALCULATION" ? initial.acceptedAnswers[1] ?? "" : ""
  );
  // توسيم الرسم: إجابات مقبولة لكل فراغ مرقّم (تُخزَّن كـ option.content مثل ملء الفراغات).
  const [diagramBlanks, setDiagramBlanks] = useState<string[]>(
    initial?.type === "DIAGRAM_LABEL" && initial.options.length
      ? initial.options.map((o) => o.content)
      : [""]
  );
  const [hasImage, setHasImage] = useState(Boolean(initial?.imageId));
  // توسيم الرسم عند الإنشاء: الصورة المختارة قبل الحفظ (تُرفع تلقائياً بعد إنشاء السؤال).
  const [pendingImage, setPendingImage] = useState<File | null>(null);
  const pendingUrl = useMemo(
    () => (pendingImage ? URL.createObjectURL(pendingImage) : null),
    [pendingImage]
  );

  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  // حماية من فقدان العمل: أيّ تغيير عن الحالة الأولى يجعل النموذج «غير محفوظ» حتى الحفظ.
  const [saved, setSaved] = useState(false);
  const snapshot = JSON.stringify([
    type, subjectId, chapterId, conceptId, content, difficulty, points, explanation, tags, mathAnswer,
    options, tfCorrect, acceptedAnswers, fillBlanks, pairs, calcValue, calcTolerance, diagramBlanks,
    pendingImage ? pendingImage.name + pendingImage.size : "",
  ]);
  const initialSnapshot = useRef(snapshot);
  const dirty = !saved && snapshot !== initialSnapshot.current;
  useUnsavedGuard(dirty);

  const subject = useMemo(
    () => subjects.find((s) => s.id === subjectId),
    [subjects, subjectId]
  );
  const chapters = subject?.chapters ?? [];
  const concepts = chapters.find((c) => c.id === chapterId)?.concepts ?? [];
  // لوحة المعادلات تُفعَّل للمواد العلمية فقط (رياضيات/فيزياء/كيمياء).
  const mathSubject = subjectLayout(subject?.name) !== null;

  const maxOptions = type === "ORDER" ? 8 : 6;
  // عدد الفراغات مُشتقّ من علامات [[ ]] في نصّ السؤال.
  const blankCount = useMemo(() => countBlanks(content), [content]);

  function setCorrect(idx: number) {
    setOptions((prev) => prev.map((o, i) => ({ ...o, isCorrect: i === idx })));
  }
  function setOptionText(idx: number, text: string) {
    setOptions((prev) =>
      prev.map((o, i) => (i === idx ? { ...o, content: text } : o))
    );
  }
  function addOption() {
    if (options.length >= maxOptions) return;
    setOptions((prev) => [...prev, { content: "", isCorrect: false }]);
  }
  // إعادة ترتيب العنصر (لسؤال الترتيب: الترتيب المعروض = الترتيب الصحيح).
  function moveOption(idx: number, dir: -1 | 1) {
    setOptions((prev) => {
      const j = idx + dir;
      if (j < 0 || j >= prev.length) return prev;
      const a = [...prev];
      [a[idx], a[j]] = [a[j], a[idx]];
      return a;
    });
  }
  function removeOption(idx: number) {
    if (options.length <= 2) return;
    setOptions((prev) => {
      const next = prev.filter((_, i) => i !== idx);
      if (!next.some((o) => o.isCorrect)) next[0].isCorrect = true;
      return next;
    });
  }

  function buildPayload() {
    const base = {
      type,
      subjectId,
      chapterId: chapterId || null,
      conceptId: conceptId || null,
      content,
      difficulty,
      points: Number(points),
      explanation,
      tags: withMathAnswerTag(
        tags
          .split(/[،,]/)
          .map((t) => t.trim())
          .filter(Boolean),
        type === "SHORT_ANSWER" && mathSubject && mathAnswer
      ),
      inBank,
    };
    if (type === "ESSAY") {
      return { ...base, acceptedAnswers: [], options: [] };
    }
    if (type === "SHORT_ANSWER") {
      return {
        ...base,
        acceptedAnswers: acceptedAnswers.map((a) => a.trim()).filter(Boolean),
        options: [],
      };
    }
    if (type === "TRUE_FALSE") {
      return {
        ...base,
        acceptedAnswers: [],
        options: TF_OPTIONS.map((c, i) => ({
          content: c,
          isCorrect: i === tfCorrect,
        })),
      };
    }
    if (type === "ORDER") {
      // الترتيب المعروض هو الترتيب الصحيح؛ لا «إجابة صحيحة».
      return {
        ...base,
        acceptedAnswers: [],
        options: options.map((o) => ({ id: o.id, content: o.content, isCorrect: false })),
      };
    }
    if (type === "FILL_BLANK") {
      // خيارٌ لكل فراغ، محتواه إجاباته المقبولة (مفصولة بـ |) بترتيب الفراغات.
      return {
        ...base,
        acceptedAnswers: [],
        options: Array.from({ length: blankCount }, (_, i) => ({
          content: (fillBlanks[i] ?? "").trim(),
          isCorrect: false,
        })),
      };
    }
    if (type === "CALCULATION") {
      const acc = [calcValue.trim()];
      if (calcTolerance.trim()) acc.push(calcTolerance.trim());
      return { ...base, acceptedAnswers: acc, options: [] };
    }
    if (type === "MATCHING") {
      return {
        ...base,
        acceptedAnswers: [],
        options: [],
        matchingPairs: pairs
          .map((p) => ({ left: p.left.trim(), right: p.right.trim() }))
          .filter((p) => p.left && p.right),
      };
    }
    if (type === "DIAGRAM_LABEL") {
      // فراغٌ مرقّم لكل سهم، محتواه إجاباته المقبولة (مفصولة بـ |).
      return {
        ...base,
        acceptedAnswers: [],
        options: diagramBlanks
          .map((c) => ({ content: c.trim(), isCorrect: false }))
          .filter((o) => o.content),
      };
    }
    return { ...base, acceptedAnswers: [], options };
  }

  // توسيم الرسم: رفع/حذف صورة السؤال (في وضع التعديل، بعد وجود السؤال).
  async function uploadImage(file: File) {
    const fd = new FormData();
    fd.append("file", file);
    const res = await fetch(`/api/teacher/questions/${questionId}/image`, {
      method: "POST",
      body: fd,
    });
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      throw new Error(d.error ?? "تعذّر رفع الصورة.");
    }
    setHasImage(true);
    router.refresh();
  }
  async function deleteImage() {
    await fetch(`/api/teacher/questions/${questionId}/image`, {
      method: "DELETE",
    });
    setHasImage(false);
    router.refresh();
  }

  // اسم الموضع بالعربية لمسار حقل (مثل options.1.content ← «الخيار 2»).
  function placeholderLabel(path: string): string {
    const parts = path.split(".");
    if (parts[0] === "content") return "نصّ السؤال";
    if (parts[0] === "explanation") return "الشرح";
    if (parts[0] === "options") return `الخيار ${Number(parts[1]) + 1}`;
    if (parts[0] === "acceptedAnswers") return "الإجابة المقبولة";
    if (parts[0] === "matchingPairs") return `زوج المطابقة ${Number(parts[1]) + 1}`;
    return "أحد الحقول";
  }

  async function submit() {
    setError("");
    // خانة معادلة فارغة (مربّع أزرق لم يُملأ) تظهر للطالب مربّعاً بلا معنى ← نمنع الحفظ ونحدّد الموضع.
    const bad = emptyPlaceholderPaths(buildPayload());
    if (bad.length > 0) {
      const where = Array.from(new Set(bad.map(placeholderLabel))).join("، ");
      setError(`في (${where}) معادلة فيها مربّع فارغ. افتح المعادلة واملأ المربّع، أو احذفها، ثم احفظ.`);
      return;
    }
    setSubmitting(true);
    const url =
      mode === "create"
        ? "/api/teacher/questions"
        : `/api/teacher/questions/${questionId}`;
    const send = (target: string) =>
      fetch(target, {
        method: mode === "create" ? "POST" : "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildPayload()),
      });
    let res = await send(url);
    // تغيير مفتاح سؤال أجاب عنه طلاب: يعرض الخادم أثره ولا ينفّذ إلا بعد التأكيد.
    if (mode === "edit" && res.ok) {
      const d = (await res.clone().json().catch(() => ({}))) as { needsConfirm?: boolean; impact?: KeyImpact };
      if (d.needsConfirm && d.impact) {
        if (!window.confirm(keyImpactMessage(d.impact))) {
          setSubmitting(false);
          return;
        }
        res = await send(`${url}?confirmKey=1`);
      }
    }
    setSubmitting(false);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error ?? "تعذّر الحفظ.");
      return;
    }
    setSaved(true); // الحفظ نجح: أوقف حارس التغييرات غير المحفوظة قبل أي تنقّل
    // تعديل: أعلِم باني الاختبار (إن كان مفتوحاً في تبويب آخر) ليحدّث السؤال فوراً.
    if (mode === "edit" && questionId) {
      const p = buildPayload();
      announceQuestionUpdate({
        id: questionId,
        content: p.content,
        type: p.type,
        points: p.points,
        difficulty: p.difficulty,
        tags: p.tags,
      });
    }
    // توسيم الرسم: إن اختيرت صورة قبل الحفظ فارفعها الآن بعد أن صار للسؤال معرّف.
    let createdData: { id?: string } | null = null;
    let imageFailed = false;
    if (mode === "create") {
      createdData = await res.json().catch(() => ({}));
      if (createdData?.id && type === "DIAGRAM_LABEL" && pendingImage) {
        try {
          const fd = new FormData();
          fd.append("file", pendingImage);
          const up = await fetch(`/api/teacher/questions/${createdData.id}/image`, {
            method: "POST",
            body: fd,
          });
          imageFailed = !up.ok;
        } catch {
          imageFailed = true;
        }
      }
    }
    // التأليف الفوريّ داخل الباني: أعِد السؤال للباني بلا تنقّل.
    if (mode === "create" && onCreated) {
      const data = createdData ?? {};
      if (data.id) {
        onCreated({
          id: data.id,
          content,
          type,
          points: Number(points),
        });
        return;
      }
    }
    // توسيم الرسم عند الإنشاء: بلا صورة مختارة أو فشل رفعها ← صفحة التعديل لرفعها/إعادة رفعها.
    if (mode === "create" && type === "DIAGRAM_LABEL" && (!pendingImage || imageFailed)) {
      const data = createdData ?? {};
      if (data.id) {
        router.push(`/teacher/questions/${data.id}/edit`);
        router.refresh();
        return;
      }
    }
    router.push("/teacher/questions");
    router.refresh();
  }

  return (
    <div className="space-y-5">
      {locked && (
        <div className="rounded-xl bg-gold/15 p-3 text-sm text-gold">
          أجاب طلاب عن هذا السؤال: يمكنك تعديل النصّ وتصحيح الإجابة الصحيحة، دون تغيير
          النوع أو إضافة خيارات أو حذفها. عند تغيير المفتاح تُعاد حسبة درجاتهم بعد تأكيدك.
        </div>
      )}

      {/* النوع */}
      <div>
        <label className="mb-1 block text-sm font-medium">نوع السؤال</label>
        <div className="flex flex-wrap gap-2">
          {(
            [
              ["MULTIPLE_CHOICE", "اختيار من متعدد"],
              ["TRUE_FALSE", "صح / خطأ"],
              ["SHORT_ANSWER", "إجابة قصيرة"],
              ["ESSAY", "مقالي"],
              ["ORDER", "ترتيب"],
              ["FILL_BLANK", "ملء الفراغات"],
              ["MATCHING", "مطابقة"],
              ["CALCULATION", "حساب"],
              ["DIAGRAM_LABEL", "توسيم رسم"],
            ] as const
          ).map(([v, label]) => (
            <button
              key={v}
              type="button"
              disabled={locked}
              onClick={() => setType(v)}
              className={`rounded-xl border px-4 py-2 text-sm transition ${
                type === v
                  ? "border-primary bg-primary-light text-primary-dark"
                  : "border-line hover:border-primary/40"
              } ${locked ? "cursor-not-allowed opacity-60" : ""}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* المادة/الفصل/المفهوم */}
      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <label className="mb-1 block text-sm font-medium">المادة</label>
          <select
            className="field"
            value={subjectId}
            onChange={(e) => {
              setSubjectId(e.target.value);
              setChapterId("");
              setConceptId("");
            }}
          >
            {subjects.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-sm font-medium">الفصل (اختياري)</label>
          <select
            className="field"
            value={chapterId}
            onChange={(e) => {
              setChapterId(e.target.value);
              setConceptId("");
            }}
          >
            <option value="">—</option>
            {chapters.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-sm font-medium">
            المفهوم (اختياري)
          </label>
          <select
            className="field"
            value={conceptId}
            onChange={(e) => setConceptId(e.target.value)}
            disabled={!chapterId}
          >
            <option value="">—</option>
            {concepts.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* نصّ السؤال */}
      <div>
        <label className="mb-1 block text-sm font-medium">نصّ السؤال</label>
        <MathTextInput customKeyboard={customKeyboard}
          multiline
          value={content}
          onChange={setContent}
          subjectName={subject?.name}
          placeholder="اكتب نصّ السؤال…"
          className="field min-h-[90px]"
        />
        {mathSubject && (
          <p className="mt-1 text-xs text-ink/50">
            زرّ <span className="font-bold">√x</span> يفتح لوحة معادلات حسب
            المادة، أو اكتب LaTeX يدويّاً بين <code dir="ltr">$ … $</code>. مثال:{" "}
            <code dir="ltr">$H_2O$</code> أو <code dir="ltr">$x^2+1$</code>.
          </p>
        )}
      </div>

      {/* الخيارات حسب النوع */}
      {type === "MULTIPLE_CHOICE" && (
        <div>
          <label className="mb-1 block text-sm font-medium">
            الخيارات (اختر الإجابة الصحيحة)
          </label>
          <div className="space-y-2">
            {options.map((o, i) => (
              <div key={i} className="flex items-center gap-2">
                <input
                  type="radio"
                  name="correct"
                  checked={o.isCorrect}
                  onChange={() => setCorrect(i)}
                  className="accent-primary"
                  aria-label="الإجابة الصحيحة"
                />
                <div className="flex-1">
                  <MathTextInput customKeyboard={customKeyboard}
                    dir="auto"
                    value={o.content}
                    onChange={(v) => setOptionText(i, v)}
                    subjectName={subject?.name}
                    placeholder={`الخيار ${i + 1}`}
                  />
                </div>
                {options.length > 2 && !locked && (
                  <button
                    type="button"
                    onClick={() => removeOption(i)}
                    className="px-2 text-ink/40 hover:text-red-500"
                    aria-label="حذف الخيار"
                  >
                    ✕
                  </button>
                )}
              </div>
            ))}
          </div>
          {options.length < 6 && !locked && (
            <button
              type="button"
              onClick={addOption}
              className="mt-2 text-sm text-primary hover:underline"
            >
              + أضف خياراً
            </button>
          )}
        </div>
      )}

      {type === "ORDER" && (
        <div>
          <label className="mb-1 block text-sm font-medium">
            العناصر بالترتيب الصحيح (يراها الطالب مخلوطةً فيرتّبها)
          </label>
          <div className="space-y-2">
            {options.map((o, i) => (
              <div key={i} className="flex items-center gap-2">
                <span className="w-6 text-center text-sm font-medium text-ink/50">
                  {i + 1}
                </span>
                <input
                  type="text"
                  className="field flex-1"
                  value={o.content}
                  onChange={(e) => setOptionText(i, e.target.value)}
                  placeholder={`العنصر ${i + 1}`}
                />
                <span className="flex">
                  <button
                    type="button"
                    onClick={() => moveOption(i, -1)}
                    disabled={i === 0}
                    className="px-1.5 text-ink/40 hover:text-primary disabled:opacity-30"
                    aria-label="أعلى"
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    onClick={() => moveOption(i, 1)}
                    disabled={i === options.length - 1}
                    className="px-1.5 text-ink/40 hover:text-primary disabled:opacity-30"
                    aria-label="أسفل"
                  >
                    ↓
                  </button>
                </span>
                {options.length > 2 && !locked && (
                  <button
                    type="button"
                    onClick={() => removeOption(i)}
                    className="px-2 text-ink/40 hover:text-red-500"
                    aria-label="حذف العنصر"
                  >
                    ✕
                  </button>
                )}
              </div>
            ))}
          </div>
          {options.length < maxOptions && !locked && (
            <button
              type="button"
              onClick={addOption}
              className="mt-2 text-sm text-primary hover:underline"
            >
              + أضف عنصراً
            </button>
          )}
        </div>
      )}

      {type === "TRUE_FALSE" && (
        <div>
          <label className="mb-1 block text-sm font-medium">
            الإجابة الصحيحة
          </label>
          <div className="flex gap-2">
            {TF_OPTIONS.map((c, i) => (
              <label
                key={c}
                className={`flex cursor-pointer items-center gap-2 rounded-xl border px-4 py-2 ${
                  tfCorrect === i
                    ? "border-primary bg-primary-light"
                    : "border-line"
                }`}
              >
                <input
                  type="radio"
                  name="tf"
                  checked={tfCorrect === i}
                  onChange={() => setTfCorrect(i)}
                  className="accent-primary"
                />
                {c}
              </label>
            ))}
          </div>
        </div>
      )}

      {type === "SHORT_ANSWER" && mathSubject && (
        <label className="flex items-start gap-2 rounded-xl border border-primary/30 bg-primary-light/30 p-3 text-sm">
          <input
            type="checkbox"
            checked={mathAnswer}
            onChange={(e) => setMathAnswer(e.target.checked)}
            className="mt-0.5 accent-primary"
          />
          <span>
            <span className="font-medium">الإجابة معادلة رياضية</span> — يُدخلها
            الطالب بلوحة المعادلات، وتُصحَّح بالتكافؤ الرمزي/العددي (مثلاً{" "}
            <code dir="ltr">2x</code> = <code dir="ltr">x·2</code>). اكتب
            الإجابات المقبولة بصيغة LaTeX.
          </span>
        </label>
      )}

      {type === "SHORT_ANSWER" && (
        <div>
          <label className="mb-1 block text-sm font-medium">
            الإجابات المقبولة (تُصحَّح بتطبيع عربي ومطابقة دقيقة)
          </label>
          <div className="space-y-2">
            {acceptedAnswers.map((a, i) => (
              <div key={i} className="flex items-center gap-2">
                <input
                  type="text"
                  className="field flex-1"
                  dir="auto"
                  value={a}
                  onChange={(e) =>
                    setAcceptedAnswers((prev) =>
                      prev.map((x, j) => (j === i ? e.target.value : x))
                    )
                  }
                  placeholder={`إجابة مقبولة ${i + 1}`}
                />
                {acceptedAnswers.length > 1 && (
                  <button
                    type="button"
                    onClick={() =>
                      setAcceptedAnswers((prev) =>
                        prev.filter((_, j) => j !== i)
                      )
                    }
                    className="px-2 text-ink/40 hover:text-red-500"
                    aria-label="حذف الإجابة"
                  >
                    ✕
                  </button>
                )}
              </div>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setAcceptedAnswers((prev) => [...prev, ""])}
            className="mt-2 text-sm text-primary hover:underline"
          >
            + أضف إجابة مقبولة
          </button>
        </div>
      )}

      {type === "FILL_BLANK" && (
        <div>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <label className="block text-sm font-medium">
              إجابات الفراغات
            </label>
            {!locked && (
              <button
                type="button"
                onClick={() =>
                  setContent((c) => `${c}${c && !c.endsWith(" ") ? " " : ""}[[ ]]`)
                }
                className="text-sm text-primary hover:underline"
              >
                + إدراج فراغ في النصّ
              </button>
            )}
          </div>
          <p className="mb-3 rounded-xl bg-primary-light/60 p-3 text-xs leading-relaxed text-primary-dark">
            اكتب نصّ السؤال أعلاه وضع علامة{" "}
            <code className="rounded bg-ink/10 px-1">[[ ]]</code> مكان كل فراغ
            (أو اضغط «إدراج فراغ»). ثم أدخل أدناه الإجابات المقبولة لكل فراغ —
            افصل المترادفات بـ <code className="rounded bg-ink/10 px-1">|</code>.
            تُصحَّح بتطبيع عربي ومطابقة دقيقة، والدرجة جزئية لكل فراغ.
          </p>
          {blankCount === 0 ? (
            <p className="rounded-xl bg-gold/15 p-3 text-sm text-gold">
              لا فراغات بعد — أضف علامة <code>[[ ]]</code> واحدة على الأقل في
              نصّ السؤال.
            </p>
          ) : (
            <div className="space-y-2">
              {Array.from({ length: blankCount }, (_, i) => (
                <div key={i} className="flex items-center gap-2">
                  <span className="w-16 shrink-0 text-sm font-medium text-ink/50">
                    الفراغ {i + 1}
                  </span>
                  <input
                    type="text"
                    className="field flex-1"
                    dir="auto"
                    value={fillBlanks[i] ?? ""}
                    onChange={(e) =>
                      setFillBlanks((prev) => {
                        const next = [...prev];
                        next[i] = e.target.value;
                        return next;
                      })
                    }
                    placeholder={`إجابات الفراغ ${i + 1} (مثال: نواة | النواة)`}
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setFillBlanks((prev) =>
                        prev.map((x, j) => (j === i ? appendSep(x) : x))
                      )
                    }
                    title="إدراج فاصل المرادفات"
                    className="shrink-0 rounded-lg border border-line px-2 py-2 text-sm text-ink/50 hover:bg-ink/5"
                  >
                    + مرادف |
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {type === "MATCHING" && (
        <div>
          <label className="mb-1 block text-sm font-medium">
            أزواج المطابقة (الأيسر ↔ الأيمن)
          </label>
          <p className="mb-2 text-xs text-ink/50">
            يرى الطالب العناصر اليسرى ويختار لكل منها العنصر الأيمن المناسب
            (تُعرَض اليمنى مخلوطةً). الدرجة جزئية لكل زوج.
          </p>
          <div className="space-y-2">
            {pairs.map((p, i) => (
              <div key={i} className="flex items-center gap-2">
                <input
                  type="text"
                  className="field flex-1"
                  dir="auto"
                  value={p.left}
                  onChange={(e) =>
                    setPairs((prev) =>
                      prev.map((x, j) => (j === i ? { ...x, left: e.target.value } : x))
                    )
                  }
                  placeholder={`العنصر الأيسر ${i + 1}`}
                />
                <span className="text-ink/40">↔</span>
                <input
                  type="text"
                  className="field flex-1"
                  dir="auto"
                  value={p.right}
                  onChange={(e) =>
                    setPairs((prev) =>
                      prev.map((x, j) => (j === i ? { ...x, right: e.target.value } : x))
                    )
                  }
                  placeholder={`المطابِق ${i + 1}`}
                />
                {pairs.length > 2 && !locked && (
                  <button
                    type="button"
                    onClick={() => setPairs((prev) => prev.filter((_, j) => j !== i))}
                    className="px-2 text-ink/40 hover:text-red-500"
                    aria-label="حذف الزوج"
                  >
                    ✕
                  </button>
                )}
              </div>
            ))}
          </div>
          {pairs.length < 8 && !locked && (
            <button
              type="button"
              onClick={() => setPairs((prev) => [...prev, { left: "", right: "" }])}
              className="mt-2 text-sm text-primary hover:underline"
            >
              + أضف زوجاً
            </button>
          )}
        </div>
      )}

      {type === "CALCULATION" && (
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-sm font-medium">
              القيمة الصحيحة
            </label>
            <input
              type="text"
              dir="ltr"
              inputMode="decimal"
              className="field"
              value={calcValue}
              onChange={(e) => setCalcValue(e.target.value)}
              placeholder="مثال: 3.14"
            />
          </div>
          <div>
            <label className="mb-1 block text-sm font-medium">
              هامش الخطأ المسموح (± اختياري)
            </label>
            <input
              type="text"
              dir="ltr"
              inputMode="decimal"
              className="field"
              value={calcTolerance}
              onChange={(e) => setCalcTolerance(e.target.value)}
              placeholder="مثال: 0.01"
            />
          </div>
        </div>
      )}

      {type === "DIAGRAM_LABEL" && (
        <div className="space-y-4">
          <div>
            <label className="mb-1 block text-sm font-medium">
              إجابات الفراغات المرقّمة
            </label>
            <p className="mb-2 rounded-xl bg-primary-light/60 p-3 text-xs leading-relaxed text-primary-dark">
              ارفع صورةً فيها أسهم مرقّمة (1، 2، 3…) تشير إلى الأجزاء، وأدخل أدناه
              الإجابة المقبولة لكل رقم بنفس ترتيب الرسم (افصل المترادفات بـ{" "}
              <code className="rounded bg-ink/10 px-1">|</code>). يملأ الطالب
              الفراغات المرقّمة، وتُصحَّح آلياً عند المطابقة وإلا راجعها المدرّس —
              بدرجة جزئية كملء الفراغات.
            </p>
            <div className="space-y-2">
              {diagramBlanks.map((b, i) => (
                <div key={i} className="flex items-center gap-2">
                  <span className="w-7 shrink-0 text-center text-sm font-medium text-ink/50">
                    {i + 1}
                  </span>
                  <input
                    type="text"
                    className="field flex-1"
                    dir="auto"
                    value={b}
                    onChange={(e) =>
                      setDiagramBlanks((prev) =>
                        prev.map((x, j) => (j === i ? e.target.value : x))
                      )
                    }
                    placeholder={`إجابة الفراغ ${i + 1} (مثال: النواة | نواة)`}
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setDiagramBlanks((prev) =>
                        prev.map((x, j) => (j === i ? appendSep(x) : x))
                      )
                    }
                    title="إدراج فاصل المرادفات"
                    className="shrink-0 rounded-lg border border-line px-2 py-2 text-sm text-ink/50 hover:bg-ink/5"
                  >
                    + مرادف |
                  </button>
                  {diagramBlanks.length > 1 && !locked && (
                    <button
                      type="button"
                      onClick={() =>
                        setDiagramBlanks((prev) => prev.filter((_, j) => j !== i))
                      }
                      className="px-2 text-ink/40 hover:text-red-500"
                      aria-label="حذف الفراغ"
                    >
                      ✕
                    </button>
                  )}
                </div>
              ))}
            </div>
            {diagramBlanks.length < 12 && !locked && (
              <button
                type="button"
                onClick={() => setDiagramBlanks((prev) => [...prev, ""])}
                className="mt-2 text-sm text-primary hover:underline"
              >
                + أضف فراغاً
              </button>
            )}
          </div>

          <div>
            <label className="mb-1 block text-sm font-medium">
              صورة الرسم (بأسهم مرقّمة)
            </label>
            {mode === "create" ? (
              <div className="space-y-3">
                {pendingImage && pendingUrl ? (
                  <div className="space-y-2">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={pendingUrl}
                      alt="معاينة الرسم"
                      className="max-h-72 rounded-xl border border-line object-contain"
                    />
                    <p className="text-xs text-ink/50">
                      ستُرفع الصورة تلقائياً عند حفظ السؤال.
                    </p>
                    <button
                      type="button"
                      onClick={() => setPendingImage(null)}
                      className="text-sm text-red-500 hover:underline"
                    >
                      إزالة الصورة
                    </button>
                  </div>
                ) : (
                  <ImageUploadField
                    onUpload={async (file) => setPendingImage(file)}
                    label="اختر صورة الرسم"
                    hint="صورة بأسهم مرقّمة بوضوح — تُضغط تلقائياً، وتُرفع عند حفظ السؤال."
                  />
                )}
              </div>
            ) : (
              <div className="space-y-3">
                {hasImage && questionId && (
                  <div className="space-y-2">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={`/api/attachments/${initial?.imageId}?t=${hasImage}`}
                      alt="رسم السؤال"
                      className="max-h-72 rounded-xl border border-line object-contain"
                    />
                    <button
                      type="button"
                      onClick={deleteImage}
                      className="text-sm text-red-500 hover:underline"
                    >
                      حذف الصورة
                    </button>
                  </div>
                )}
                <ImageUploadField
                  onUpload={uploadImage}
                  label={hasImage ? "استبدال الصورة" : "رفع صورة الرسم"}
                  hint="صورة بأسهم مرقّمة بوضوح — تُضغط تلقائياً قبل الرفع."
                />
              </div>
            )}
          </div>
        </div>
      )}

      {/* الصعوبة/العلامة */}
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="mb-1 block text-sm font-medium">الصعوبة</label>
          <select
            className="field"
            value={difficulty}
            onChange={(e) => setDifficulty(e.target.value as typeof difficulty)}
          >
            {DIFFICULTIES.map((d) => (
              <option key={d.v} value={d.v}>
                {d.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-sm font-medium">الدرجة</label>
          <input
            type="number"
            min={0.25}
            step={0.25}
            className="field"
            value={points}
            onChange={(e) => setPoints(Number(e.target.value))}
          />
        </div>
      </div>

      {/* الشرح/الوسوم */}
      <div>
        <label className="mb-1 block text-sm font-medium">الشرح (اختياري)</label>
        <MathTextInput customKeyboard={customKeyboard}
          multiline
          value={explanation}
          onChange={setExplanation}
          subjectName={subject?.name}
          placeholder="شرح يظهر للطالب بعد الإجابة…"
          className="field min-h-[70px]"
        />
      </div>
      <div>
        <label className="mb-1 block text-sm font-medium">وسوم (اختياري)</label>
        <p className="mb-1.5 text-xs text-ink/50">
          كلمات مفتاحية تسرّع إيجاد هذا السؤال في بنك الأسئلة وعند بناء الاختبار — افصل بينها بفاصلة.
        </p>
        <input
          type="text"
          className="field"
          value={tags}
          onChange={(e) => setTags(e.target.value)}
          placeholder="مثال: كهرباء، تيار، أساسي"
        />
      </div>

      {error && (
        <p className="rounded-xl bg-red-50 p-3 text-sm text-red-600">{error}</p>
      )}

      <div className="flex gap-2">
        <button
          onClick={submit}
          disabled={submitting}
          className="btn-primary"
        >
          {submitting ? "جارٍ الحفظ…" : mode === "create" ? "حفظ السؤال" : "حفظ التعديلات"}
        </button>
        <button
          onClick={() => {
            if (dirty && !window.confirm("لديك تغييرات غير محفوظة ستضيع. هل تريد الإلغاء؟")) return;
            setSaved(true);
            router.push("/teacher/questions");
          }}
          className="rounded-xl border border-line px-5 py-3 font-medium hover:bg-ink/5"
        >
          إلغاء
        </button>
      </div>
    </div>
  );
}

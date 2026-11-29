"use client";
// src/components/student/QuizRunner.tsx
// مُشغّل الاختبار للطالب: بدء/استئناف، عرض الأسئلة، تصحيح فوري، ثم النتيجة والمراجعة.
// لا يستقبل أي إجابة صحيحة قبل الإرسال؛ المؤقّت عرضيّ فقط والفرض على الخادم.
import { useCallback, useEffect, useRef, useState } from "react";
import StudentMessageBox, { type StudentPastMessage } from "@/components/student/StudentMessageBox";
import Link from "next/link";
import { splitFillTemplate, countBlanks } from "@/lib/grading";
import AppealBox, { type AppealState } from "@/components/student/AppealBox";
import StudentArchiveToggle from "@/components/student/StudentArchiveToggle";
import PrintButton from "@/components/student/PrintButton";
import { CERTIFICATE_THRESHOLD } from "@/lib/certificate";
import MathText from "@/components/MathText";
import {
  questionLang,
  subjectLang,
  paragraphDir,
  displayOptionLabel,
  displayOptionContent,
  type Lang,
} from "@/lib/textDir";
import MathAnswerInput from "@/components/math/MathAnswerInput";
import DiagramImage from "@/components/student/DiagramImage";
import MatchingPicker from "@/components/student/MatchingPicker";
import ConfirmDialog from "@/components/student/ConfirmDialog";
import { retakeMessage, type RetakeInfo } from "@/lib/retake";

type Gender = "MALE" | "FEMALE";

interface SanitizedOption {
  id: string;
  label: string;
  content: string;
  orderNum: number;
}
interface Question {
  nodeId: string;
  questionId: string;
  type: string;
  content: string;
  points: number;
  options: SanitizedOption[];
  index: number;
  total: number;
  matchLefts?: { id: string; text: string }[];
  matchRights?: string[];
  blankCount?: number;
  imageId?: string | null;
  mathInput?: boolean; // إجابة قصيرة رياضية → لوحة معادلات
  mathLayout?: "math" | "physics" | "chemistry";
  customKeyboard?: { latex: string; label: string }[];
  // وضع المراجعة: إجابة الطالب السابقة عن هذا السؤال (لإعادة ملء الحقول).
  previous?: { optionIds: string[]; text: string | null } | null;
}
interface ReviewItem {
  nodeId: string;
  index: number;
  answered: boolean;
  /** مقتطف من نصّ السؤال ليتعرّف عليه الطالب بلا حفظ رقمه. */
  title: string;
}
interface Reveal {
  needsReview: boolean;
  isCorrect: boolean;
  scoreEarned: number;
  points: number;
  explanation: string | null;
  correctOptions: { id: string; label: string; content: string }[];
  acceptedAnswers: string[];
}
interface ResultItem {
  index: number;
  type: string;
  content: string;
  points: number;
  scoreEarned: number;
  isCorrect: boolean;
  answered: boolean;
  needsReview: boolean;
  isCancelled: boolean;
  explanation: string | null;
  textAnswer: string | null;
  acceptedAnswers: string[];
  options: {
    id: string;
    label: string;
    content: string;
    isCorrect: boolean;
    selected: boolean;
  }[];
}
interface ResultData {
  quizTitle: string;
  status: string;
  totalScore: number;
  maxPossibleScore: number;
  percentage: number;
  teacherFeedback?: string | null;
  messages?: StudentPastMessage[];
  items: ResultItem[];
  sessionId?: string;
  quizId?: string;
  appealable?: boolean;
  appeal?: AppealState | null;
  archived?: boolean;
}

type Phase =
  | "intro"
  | "loading"
  | "question"
  | "feedback"
  | "finished"
  | "review"
  | "error";

function mmss(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

export default function QuizRunner({
  quizId,
  title,
  description,
  questionCount,
  timeLimitSec,
  gender,
  viewSessionId,
  subjectName,
  attemptsUsed = 0,
  maxAttempts = 1,
  resumable = false,
}: {
  quizId: string;
  title: string;
  description: string | null;
  questionCount: number;
  timeLimitSec: number | null;
  gender: Gender;
  // عرض نتيجة منتهية مباشرةً (رابط "عرض النتيجة") بلا المرور بشاشة «ابدأ
  // الاختبار» — لمراجعة نتيجة/ردّ رسالة دون إيحاء ببدء محاولة جديدة.
  viewSessionId?: string;
  /** اسم المادة (لتحديد لغة الأسئلة اللاتينية: إنكليزي/فرنسي). */
  subjectName?: string;
  /** المحاولات المنتهية، والحدّ المسموح، وهل توجد محاولة جارية — لشاشة البداية. */
  attemptsUsed?: number;
  maxAttempts?: number;
  resumable?: boolean;
}) {
  // تنبيه «محاولة إضافية»: يفرضه الخادم فيظهر حتى لو كانت الصفحة قديمة.
  const [retake, setRetake] = useState<RetakeInfo | null>(null);
  const hint = subjectLang(subjectName);
  const [phase, setPhase] = useState<Phase>(viewSessionId ? "loading" : "intro");
  const [error, setError] = useState<string>("");
  const [sessionId, setSessionId] = useState<string>("");
  const [question, setQuestion] = useState<Question | null>(null);
  const [selected, setSelected] = useState<string>("");
  const [text, setText] = useState<string>("");
  const [reveal, setReveal] = useState<Reveal | null>(null);
  const [pendingFinish, setPendingFinish] = useState(false);
  const [nextQuestion, setNextQuestion] = useState<Question | null>(null);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [result, setResult] = useState<ResultData | null>(null);
  const [skipNote, setSkipNote] = useState("");
  const [ordered, setOrdered] = useState<SanitizedOption[]>([]);
  const [blanks, setBlanks] = useState<string[]>([]);
  const [matches, setMatches] = useState<string[]>([]);
  const submitting = useRef(false);
  // وضع المراجعة قبل التسليم النهائي (يفعّله المدرّس لكل اختبار).
  const [reviewMode, setReviewMode] = useState(false);
  const [reviewItems, setReviewItems] = useState<ReviewItem[] | null>(null);
  // نافذة تأكيد: «last» = إرسال آخر سؤال ينهي الاختبار، «final» = التسليم النهائي.
  const [confirm, setConfirm] = useState<null | "last" | "final">(null);
  const [finishing, setFinishing] = useState(false);
  // «علّم للمراجعة»: علامة شخصية للطالب تُحفَظ على جهازه لهذه الجلسة (لا تؤثّر في الدرجة).
  const [flags, setFlags] = useState<Set<string>>(new Set());
  // تصفية قائمة المراجعة (عرضيّ فقط): الكل / غير المُجاب / المعلَّم.
  const [reviewFilter, setReviewFilter] = useState<"all" | "unanswered" | "flagged">("all");
  useEffect(() => {
    if (!sessionId) return;
    try {
      const raw = localStorage.getItem(`quiz-flags:${sessionId}`);
      setFlags(new Set(raw ? (JSON.parse(raw) as string[]) : []));
    } catch {
      setFlags(new Set());
    }
  }, [sessionId]);
  const toggleFlag = useCallback(
    (nodeId: string) => {
      setFlags((prev) => {
        const next = new Set(prev);
        if (next.has(nodeId)) next.delete(nodeId);
        else next.add(nodeId);
        try {
          localStorage.setItem(`quiz-flags:${sessionId}`, JSON.stringify([...next]));
        } catch {
          // التخزين غير متاح: تبقى العلامة في الذاكرة فقط.
        }
        return next;
      });
    },
    [sessionId]
  );
  // يُزيل العلامة (إن وُجدت): عند حفظ الإجابة صراحةً بعد المراجعة لم يعد السؤال بحاجة لمراجعة.
  const unflag = useCallback(
    (nodeId: string) => {
      setFlags((prev) => {
        if (!prev.has(nodeId)) return prev;
        const next = new Set(prev);
        next.delete(nodeId);
        try {
          localStorage.setItem(`quiz-flags:${sessionId}`, JSON.stringify([...next]));
        } catch {
          // التخزين غير متاح: يُزال من الذاكرة فقط.
        }
        return next;
      });
    },
    [sessionId]
  );
  // قائمة أسئلة الجلسة (ترتيبها + الحالة) تُحمَّل في وضع المراجعة ليعمل التنقّل بالأسهم.
  const loadReviewItems = useCallback(async () => {
    if (!sessionId) return;
    const res = await fetch(`/api/student/sessions/${sessionId}/review`);
    const data = await res.json().catch(() => ({}));
    if (res.ok && Array.isArray(data.items)) setReviewItems(data.items as ReviewItem[]);
  }, [sessionId]);
  useEffect(() => {
    if (reviewMode && phase === "question" && !reviewItems) void loadReviewItems();
  }, [reviewMode, phase, reviewItems, loadReviewItems]);

  // تهيئة حقول السؤال: فارغة، أو بإجابة الطالب السابقة (وضع المراجعة).
  useEffect(() => {
    if (!question) return;
    const prev = question.previous ?? null;
    const parseArr = (t: string | null | undefined): string[] => {
      try {
        const a = JSON.parse(t ?? "[]");
        return Array.isArray(a) ? a.map((x) => (typeof x === "string" ? x : "")) : [];
      } catch {
        return [];
      }
    };
    // سؤال الترتيب: ابدأ بالترتيب المعروض (المخلوط) ثم يرتّبه الطالب.
    if (question.type === "ORDER") {
      const byId = new Map(question.options.map((o) => [o.id, o]));
      const restored = (prev?.text ? prev.text.split(",") : [])
        .map((id) => byId.get(id))
        .filter((o): o is SanitizedOption => Boolean(o));
      setOrdered(restored.length === question.options.length ? restored : question.options);
    }
    // ملء الفراغات: خانة لكل فراغ في نصّ القالب. توسيم الرسم: خانة لكل فراغ مرقّم.
    if (question.type === "FILL_BLANK" || question.type === "DIAGRAM_LABEL") {
      const n =
        question.type === "FILL_BLANK"
          ? countBlanks(question.content)
          : question.blankCount ?? 0;
      const arr = parseArr(prev?.text);
      setBlanks(Array.from({ length: n }, (_, i) => arr[i] ?? ""));
    }
    // المطابقة: اختيار لكل عنصر أيسر.
    if (question.type === "MATCHING") {
      const n = question.matchLefts?.length ?? 0;
      const arr = parseArr(prev?.text);
      setMatches(Array.from({ length: n }, (_, i) => arr[i] ?? ""));
    }
    if (prev) {
      if (question.type === "MULTIPLE_CHOICE" || question.type === "TRUE_FALSE")
        setSelected(prev.optionIds[0] ?? "");
      else if (
        question.type === "SHORT_ANSWER" ||
        question.type === "ESSAY" ||
        question.type === "CALCULATION"
      )
        setText(prev.text ?? "");
    }
  }, [question]);

  function moveOrdered(idx: number, dir: -1 | 1) {
    setOrdered((prev) => {
      const j = idx + dir;
      if (j < 0 || j >= prev.length) return prev;
      const a = [...prev];
      [a[idx], a[j]] = [a[j], a[idx]];
      return a;
    });
  }

  const startedFeedback = phase === "feedback";

  const loadResult = useCallback(async (sid: string) => {
    setPhase("loading");
    const res = await fetch(`/api/student/sessions/${sid}/result`);
    if (!res.ok) {
      setError("تعذّر تحميل النتيجة.");
      setPhase("error");
      return;
    }
    setResult((await res.json()) as ResultData);
    setPhase("finished");
  }, []);

  // عرض نتيجة سابقة مباشرةً عند الطلب الصريح (?view=result) — مرّة واحدة فقط.
  useEffect(() => {
    if (viewSessionId) void loadResult(viewSessionId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const start = useCallback(async (confirmedRetake = false) => {
    setRetake(null);
    setPhase("loading");
    setError("");
    const res = await fetch(`/api/student/quizzes/${quizId}/start${confirmedRetake ? "?retake=1" : ""}`, {
      method: "POST",
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error ?? "تعذّر بدء الاختبار.");
      setPhase("error");
      return;
    }
    if (data.needsConfirm) {
      setRetake({ attempt: data.attempt, maxAttempts: data.maxAttempts });
      setPhase("intro");
      return;
    }
    setSessionId(data.sessionId);
    setReviewMode(Boolean(data.reviewMode));
    if (data.finished || !data.question) {
      await loadResult(data.sessionId);
      return;
    }
    setQuestion(data.question as Question);
    setRemaining(data.timeRemainingSec ?? null);
    setSelected("");
    setText("");
    setReveal(null);
    setPhase("question");
  }, [quizId, loadResult]);

  // وضع المراجعة: قائمة الأسئلة وحالة كلٍّ، والانتقال لسؤال، والتسليم النهائي.
  const openReview = useCallback(async () => {
    if (submitting.current) return;
    submitting.current = true;
    const res = await fetch(`/api/student/sessions/${sessionId}/review`);
    const data = await res.json().catch(() => ({}));
    submitting.current = false;
    if (!res.ok) {
      setError(data.error ?? "تعذّر تحميل قائمة الأسئلة.");
      setPhase("error");
      return;
    }
    if (data.finished) {
      await loadResult(sessionId);
      return;
    }
    setReviewItems(data.items as ReviewItem[]);
    if (typeof data.timeRemainingSec === "number") setRemaining(data.timeRemainingSec);
    setConfirm(null);
    setPhase("review");
  }, [sessionId, loadResult]);

  const gotoNode = useCallback(
    async (nodeId: string) => {
      if (submitting.current) return;
      submitting.current = true;
      const res = await fetch(`/api/student/sessions/${sessionId}/goto`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nodeId }),
      });
      const data = await res.json().catch(() => ({}));
      submitting.current = false;
      if (!res.ok) {
        setError(data.error ?? "تعذّر فتح السؤال.");
        setPhase("error");
        return;
      }
      if (data.finished) {
        await loadResult(sessionId);
        return;
      }
      setSelected("");
      setText("");
      setSkipNote("");
      setQuestion(data.question as Question);
      setPhase("question");
    },
    [sessionId, loadResult]
  );

  const finalSubmit = useCallback(async () => {
    if (submitting.current) return;
    submitting.current = true;
    setFinishing(true);
    const res = await fetch(`/api/student/sessions/${sessionId}/finish`, { method: "POST" });
    const data = await res.json().catch(() => ({}));
    submitting.current = false;
    setFinishing(false);
    setConfirm(null);
    if (!res.ok) {
      setError(data.error ?? "تعذّر التسليم.");
      setPhase("error");
      return;
    }
    await loadResult(sessionId);
  }, [sessionId, loadResult]);

  const submit = useCallback(async (opts?: { thenReview?: boolean; thenGoto?: string; thenFinal?: boolean; clearFlag?: boolean }) => {
    if (submitting.current || !question) return;
    submitting.current = true;
    setSkipNote("");
    const optionIds =
      question.type === "ORDER"
        ? ordered.map((o) => o.id)
        : selected
        ? [selected]
        : [];
    // الفراغات/توسيم الرسم/المطابقة: تُرسَل الإجابات مصفوفةً مرتّبةً (JSON) في حقل النصّ.
    const textPayload =
      question.type === "FILL_BLANK" || question.type === "DIAGRAM_LABEL"
        ? JSON.stringify(blanks)
        : question.type === "MATCHING"
        ? JSON.stringify(matches)
        : text;
    const res = await fetch(`/api/student/sessions/${sessionId}/answer`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        nodeId: question.nodeId,
        optionIds,
        textAnswer: textPayload,
      }),
    });
    const data = await res.json();
    submitting.current = false;
    if (!res.ok) {
      setError(data.error ?? "تعذّر إرسال الإجابة.");
      setPhase("error");
      return;
    }
    if (data.expired) {
      await loadResult(sessionId);
      return;
    }
    // وضع المراجعة: لا إنهاء تلقائي؛ بعد آخر سؤال تُفتح قائمة المراجعة.
    if (data.review) {
      setConfirm(null);
      // علّم هذا السؤال «مُجاباً» محلياً فتتحدّث القائمة والعدّاد فوراً.
      const savedId = question.nodeId;
      setReviewItems((prev) => prev && prev.map((i) => (i.nodeId === savedId ? { ...i, answered: true } : i)));
      // «حفظ الإجابة» الصريح يُنهي مراجعة السؤال فتزول علامته (الحفظ التلقائي بالأسهم/التسليم لا يمسحها).
      if (opts?.clearFlag) unflag(savedId);
      if (opts?.thenFinal) {
        await finalSubmit();
        return;
      }
      if (opts?.thenGoto) {
        await gotoNode(opts.thenGoto);
        return;
      }
      if (opts?.thenReview || data.allAnswered) {
        await openReview();
        return;
      }
      setSelected("");
      setText("");
      setSkipNote("");
      setQuestion(data.next as Question);
      setPhase("question");
      return;
    }
    // وضع «الكشف في النهاية»: لا تصحيح فوري — تقدّم مباشرةً.
    if (!data.reveal) {
      if (data.finished) {
        await loadResult(sessionId);
      } else {
        setQuestion(data.next as Question);
        setSelected("");
        setText("");
        setReveal(null);
        setPhase("question");
      }
      return;
    }
    setReveal(data.reveal as Reveal);
    setPendingFinish(Boolean(data.finished));
    setNextQuestion((data.next as Question) ?? null);
    setPhase("feedback");
  }, [question, selected, text, ordered, blanks, matches, sessionId, loadResult, openReview, finalSubmit, gotoNode, unflag]);

  const goNext = useCallback(() => {
    if (pendingFinish) {
      void loadResult(sessionId);
      return;
    }
    setQuestion(nextQuestion);
    setNextQuestion(null);
    setReveal(null);
    setSelected("");
    setText("");
    setPhase("question");
  }, [pendingFinish, nextQuestion, sessionId, loadResult]);

  const skip = useCallback(async () => {
    if (submitting.current || !question) return;
    submitting.current = true;
    setSkipNote("");
    const res = await fetch(`/api/student/sessions/${sessionId}/skip`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ nodeId: question.nodeId }),
    });
    const data = await res.json();
    submitting.current = false;
    if (!res.ok) {
      setError(data.error ?? "تعذّر التخطّي.");
      setPhase("error");
      return;
    }
    if (data.expired) {
      await loadResult(sessionId);
      return;
    }
    if (data.sameNode) {
      setSkipNote("هذا آخر سؤال متبقٍّ — أجب عنه لإنهاء الاختبار.");
      return;
    }
    setQuestion(data.next as Question);
    setSelected("");
    setText("");
    setReveal(null);
    setPhase("question");
  }, [question, sessionId, loadResult]);

  // المؤقّت العرضي — يتناقص كل ثانية أثناء عرض السؤال.
  useEffect(() => {
    if ((phase !== "question" && phase !== "review") || remaining == null) return;
    if (remaining <= 0) {
      void (phase === "review" ? finalSubmit() : submit());
      return;
    }
    const t = setTimeout(() => setRemaining((r) => (r == null ? r : r - 1)), 1000);
    return () => clearTimeout(t);
  }, [phase, remaining, submit, finalSubmit]);

  // زرّ «إرسال الإجابة»: آخر سؤال في اختبار بلا مراجعة ينهي الاختبار فوراً، فنطلب تأكيداً.
  function requestSubmit() {
    if (!reviewMode && question && question.index === question.total) {
      setConfirm("last");
      return;
    }
    // وضع المراجعة: الزرّ الصريح «حفظ الإجابة» يمسح علامة «للمراجعة» عن هذا السؤال.
    void submit(reviewMode ? { clearFlag: true } : undefined);
  }

  // ── العرض ──
  if (phase === "intro") {
    const exhausted = !resumable && attemptsUsed > 0 && attemptsUsed >= maxAttempts;
    const again = !resumable && attemptsUsed > 0 && !exhausted;
    return (
      <div className="card p-6">
        <h2 className="font-display text-2xl font-bold">{title}</h2>
        {description && <p className="mt-2 text-ink/70">{description}</p>}
        <ul className="mt-4 space-y-1 text-sm text-ink/70">
          <li>عدد الأسئلة: {questionCount}</li>
          {timeLimitSec && <li>المدة: {Math.round(timeLimitSec / 60)} دقيقة</li>}
        </ul>
        {again && (
          <p className="mt-4 rounded-xl bg-gold/10 p-3 text-sm font-medium text-gold">
            سبق تقديم هذا الاختبار. المحاولة القادمة رقم {attemptsUsed + 1} من {maxAttempts}.
          </p>
        )}
        {exhausted ? (
          <p className="mt-4 rounded-xl bg-gold/10 p-3 text-sm font-medium text-gold">
            سبق تقديم هذا الاختبار، ولا محاولات متبقّية.
          </p>
        ) : (
          <p className="mt-4 rounded-xl bg-primary-light p-3 text-sm text-primary-dark">
            بمجرّد البدء يعمل المؤقّت ولا يتوقّف. أجب عن كل سؤال ثم انتقل للتالي.
          </p>
        )}
        <div className="mt-5 flex flex-wrap items-center gap-3">
          {!exhausted && (
            <button onClick={() => void start()} className="btn-primary">
              {resumable ? "استئناف الاختبار" : again ? "بدء محاولة إضافية" : "ابدأ الاختبار"}
            </button>
          )}
          {attemptsUsed > 0 && (
            <Link
              href={`/student/quizzes/${quizId}?view=result`}
              className={exhausted ? "btn-primary" : "py-2 text-sm text-primary hover:underline"}
            >
              عرض نتيجتي السابقة
            </Link>
          )}
        </div>
        {retake && (
          <ConfirmDialog
            title="محاولة إضافية"
            body={retakeMessage(retake, Boolean(timeLimitSec))}
            confirmLabel="نعم، بدء المحاولة"
            cancelLabel="لا، رجوع"
            onConfirm={() => void start(true)}
            onCancel={() => setRetake(null)}
          />
        )}
      </div>
    );
  }

  if (phase === "loading") {
    return <div className="card p-8 text-center text-ink/60">جارٍ التحميل…</div>;
  }

  if (phase === "error") {
    return (
      <div className="card p-6">
        <p className="text-red-600">{error}</p>
        <Link href="/student/quizzes" className="btn-primary mt-4">
          العودة لاختباراتي
        </Link>
      </div>
    );
  }

  if (phase === "finished" && result) {
    return (
      <ResultView
        result={result}
        hint={hint}
        onReload={() => sessionId && void loadResult(sessionId)}
      />
    );
  }

  if (phase === "review" && reviewItems) {
    const unanswered = reviewItems.filter((i) => !i.answered);
    const flaggedItems = reviewItems.filter((i) => flags.has(i.nodeId));
    // فلتر فارغ (مثلاً أجاب عن كل ما فاته) يرجع تلقائياً إلى «الكل» بدل قائمة فارغة.
    const activeFilter =
      reviewFilter === "unanswered" && unanswered.length === 0
        ? "all"
        : reviewFilter === "flagged" && flaggedItems.length === 0
          ? "all"
          : reviewFilter;
    const visibleItems =
      activeFilter === "unanswered" ? unanswered : activeFilter === "flagged" ? flaggedItems : reviewItems;
    const filterChips: { key: "all" | "unanswered" | "flagged"; label: string }[] = [
      { key: "all", label: `الكل (${reviewItems.length})` },
      ...(unanswered.length > 0 ? [{ key: "unanswered" as const, label: `غير المُجاب (${unanswered.length})` }] : []),
      ...(flaggedItems.length > 0 ? [{ key: "flagged" as const, label: `🚩 المعلَّم (${flaggedItems.length})` }] : []),
    ];
    return (
      <div className="space-y-4">
        <div className="flex items-center justify-between text-sm text-ink/60">
          <span>مراجعة الإجابات</span>
          {remaining != null && (
            <span
              className={`rounded-lg px-2 py-1 font-medium ${
                remaining <= 30 ? "bg-red-100 text-red-700" : "bg-ink/5 text-ink/70"
              }`}
            >
              ⏱ {mmss(remaining)}
            </span>
          )}
        </div>
        <div className="card p-4 sm:p-6">
          <h3 className="font-display text-lg font-bold">راجع إجاباتك قبل التسليم</h3>
          <p className="mt-1 text-sm text-ink/70">
            أجبتَ عن {reviewItems.length - unanswered.length} من {reviewItems.length}. ابدأ المراجعة من أول
            سؤال وتنقّل بالأسهم، أو اضغط أيَّ سؤال لتعديل إجابته. يمكنك «التسليم النهائي» في أي وقت.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void gotoNode(reviewItems[0].nodeId)}
              className="btn-primary px-4 py-2 text-sm"
            >
              ابدأ المراجعة من أول سؤال
            </button>
            {unanswered.length > 0 && (
              <button
                type="button"
                onClick={() => void gotoNode(unanswered[0].nodeId)}
                className="rounded-xl border border-line px-4 py-2 text-sm font-medium hover:bg-ink/5"
              >
                أول سؤال غير مُجاب ({unanswered.length})
              </button>
            )}
            {flaggedItems.length > 0 && (
              <button
                type="button"
                onClick={() => void gotoNode(flaggedItems[0].nodeId)}
                className="rounded-xl border border-line px-4 py-2 text-sm font-medium hover:bg-ink/5"
              >
                🚩 أول سؤال معلَّم ({flaggedItems.length})
              </button>
            )}
          </div>
          {filterChips.length > 1 && (
            <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="تصفية الأسئلة">
              {filterChips.map((c) => (
                <button
                  key={c.key}
                  type="button"
                  aria-pressed={activeFilter === c.key}
                  onClick={() => setReviewFilter(c.key)}
                  className={`rounded-full border px-3 py-1 text-xs font-medium transition ${
                    activeFilter === c.key
                      ? "border-primary bg-primary-light text-primary-dark"
                      : "border-line hover:bg-ink/5"
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>
          )}
          <ul className="mt-4 divide-y divide-line overflow-hidden rounded-xl border border-line">
            {visibleItems.map((it) => (
              <li key={it.nodeId}>
                <button
                  type="button"
                  onClick={() => void gotoNode(it.nodeId)}
                  className="flex w-full items-center gap-3 px-3 py-2.5 text-start transition hover:bg-ink/5"
                  aria-label={`السؤال ${it.index} — ${it.answered ? "مُجاب" : "غير مُجاب"}`}
                >
                  <span className="w-7 shrink-0 text-center font-bold text-ink/60">{it.index}</span>
                  <span dir="auto" className="min-w-0 flex-1 truncate text-sm">
                    {it.title || "سؤال"}
                  </span>
                  {flags.has(it.nodeId) && (
                    <span title="معلَّم للمراجعة" aria-label="معلَّم للمراجعة">
                      🚩
                    </span>
                  )}
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${
                      it.answered
                        ? "bg-primary-light text-primary-dark"
                        : "bg-amber-100 text-amber-900"
                    }`}
                  >
                    {it.answered ? "مُجاب" : "غير مُجاب"}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-ink/60">غير المُجاب يُحسب صفراً إن سلّمتَ هكذا.</p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row">
          <button onClick={() => setConfirm("final")} className="btn-primary w-full sm:w-auto">
            تسليم نهائي
          </button>
        </div>
        {confirm === "final" && (
          <ConfirmDialog
            title="التسليم النهائي؟"
            body={
              unanswered.length > 0
                ? `لديك ${unanswered.length} ${unanswered.length === 1 ? "سؤال" : "أسئلة"} غير مُجاب (تُحسب صفراً). بعد التسليم لا يمكنك تعديل أي إجابة.`
                : "بعد التسليم ينتهي الاختبار ولا يمكنك تعديل أي إجابة."
            }
            confirmLabel="نعم، سلّم الاختبار"
            cancelLabel="العودة للمراجعة"
            busy={finishing}
            onConfirm={() => void finalSubmit()}
            onCancel={() => setConfirm(null)}
          />
        )}
      </div>
    );
  }

  if ((phase === "question" || startedFeedback) && question) {
    const isOrder = question.type === "ORDER";
    const isFill = question.type === "FILL_BLANK";
    const isDiagram = question.type === "DIAGRAM_LABEL";
    const isMatch = question.type === "MATCHING";
    // اتجاه حقول الكتابة حسب لغة السؤال: `dir="auto"` على حقلٍ فارغ يُحَلّ LTR (المؤشّر والنصّ البديل يميناً→يساراً
    // خاطئاً في السؤال العربي) فنثبّته من لغة السؤال، فيبدأ الطالب العربي من اليمين.
    const inputDir = paragraphDir(questionLang(question, hint));
    const isShort =
      !isOrder &&
      !isFill &&
      !isDiagram &&
      !isMatch &&
      question.options.length === 0;
    const canSubmit = isFill || isDiagram
      ? blanks.some((b) => b.trim().length > 0)
      : isMatch
      ? matches.some((m) => m)
      : isShort
      ? text.trim().length > 0
      : isOrder
      ? ordered.length > 0
      : selected !== "";
    // تنقّل المراجعة: يحفظ الإجابة الحالية (إن وُجدت) ثم ينتقل للسؤال المجاور بترتيب الطالب.
    const navigate = async (dir: -1 | 1) => {
      const target = reviewItems?.[question.index - 1 + dir];
      if (!target) return;
      if (canSubmit) await submit({ thenGoto: target.nodeId });
      else await gotoNode(target.nodeId);
    };
    const pendingUnanswered = reviewItems
      ? reviewItems.filter((i) => !i.answered && !(canSubmit && i.nodeId === question.nodeId)).length
      : null;
    return (
      <div className="space-y-4">
        <div className="flex items-center justify-between text-sm text-ink/60">
          <span>
            السؤال {question.index} من {question.total}
          </span>
          {remaining != null && (
            <span
              className={`rounded-lg px-2 py-1 font-medium ${
                remaining <= 30 ? "bg-red-100 text-red-700" : "bg-ink/5 text-ink/70"
              }`}
            >
              ⏱ {mmss(remaining)}
            </span>
          )}
        </div>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-ink/10">
          <div
            className="h-full rounded-full bg-primary transition-all duration-300"
            style={{
              width: `${Math.round((question.index / question.total) * 100)}%`,
            }}
          />
        </div>

        <div className="card p-4 sm:p-6">
          {!isFill && (
            <p dir="auto" className="mb-4 text-base font-medium leading-relaxed sm:mb-5 sm:text-lg">
              <MathText text={question.content} />
            </p>
          )}

          {isDiagram ? (
            <div className="space-y-3">
              {question.imageId && (
                <DiagramImage key={question.imageId} id={question.imageId} />
              )}
              <p className="text-sm text-ink/60">
                املأ الفراغات المرقّمة حسب الأسهم في الرسم:
              </p>
              <div className="space-y-2">
                {blanks.map((b, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <span className="w-7 shrink-0 text-center text-sm font-bold text-primary">
                      {i + 1}
                    </span>
                    <input
                      type="text"
                      value={b}
                      disabled={startedFeedback}
                      onChange={(e) =>
                        setBlanks((prev) => {
                          const next = [...prev];
                          next[i] = e.target.value;
                          return next;
                        })
                      }
                      placeholder={`التسمية ${i + 1}`}
                      dir={inputDir}
                      className="field flex-1"
                      aria-label={`التسمية ${i + 1}`}
                    />
                  </div>
                ))}
              </div>
            </div>
          ) : isFill ? (
            <div dir="auto" className="text-lg leading-loose">
              {splitFillTemplate(question.content).map((part, i, arr) => (
                <span key={i}>
                  <span className="font-medium">{part}</span>
                  {i < arr.length - 1 && (
                    <input
                      type="text"
                      value={blanks[i] ?? ""}
                      disabled={startedFeedback}
                      onChange={(e) =>
                        setBlanks((prev) => {
                          const next = [...prev];
                          next[i] = e.target.value;
                          return next;
                        })
                      }
                      placeholder={`${i + 1}`}
                      dir={inputDir}
                      className="mx-1 inline-block w-20 rounded-lg border border-line bg-surface px-2 py-1 text-center text-sm align-middle focus:border-primary focus:outline-none sm:w-32 sm:text-base"
                      aria-label={`الفراغ ${i + 1}`}
                    />
                  )}
                </span>
              ))}
            </div>
          ) : isOrder ? (
            <div className="space-y-2">
              <p className="mb-1 text-sm text-ink/60">
                رتّب العناصر بالترتيب الصحيح (استخدم الأسهم):
              </p>
              {ordered.map((o, i) => (
                <div
                  key={o.id}
                  dir="auto"
                  className="flex items-center gap-2 rounded-xl border border-line p-3"
                >
                  <span className="w-6 text-center text-sm font-bold text-primary">
                    {i + 1}
                  </span>
                  <span className="flex-1">
                    <MathText text={o.content} />
                  </span>
                  {!startedFeedback && (
                    <span className="flex shrink-0 gap-2">
                      <button
                        type="button"
                        onClick={() => moveOrdered(i, -1)}
                        disabled={i === 0}
                        className="flex h-10 w-10 items-center justify-center rounded-lg border-2 border-ink/50 text-xl font-bold text-ink hover:border-primary hover:bg-primary-light hover:text-primary disabled:opacity-30"
                        aria-label="نقل لأعلى"
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        onClick={() => moveOrdered(i, 1)}
                        disabled={i === ordered.length - 1}
                        className="flex h-10 w-10 items-center justify-center rounded-lg border-2 border-ink/50 text-xl font-bold text-ink hover:border-primary hover:bg-primary-light hover:text-primary disabled:opacity-30"
                        aria-label="نقل لأسفل"
                      >
                        ↓
                      </button>
                    </span>
                  )}
                </div>
              ))}
            </div>
          ) : isMatch ? (
            <MatchingPicker
              lefts={question.matchLefts ?? []}
              rights={question.matchRights ?? []}
              value={matches}
              onChange={setMatches}
              disabled={startedFeedback}
              lang={questionLang(question, hint)}
            />
          ) : isShort ? (
            question.type === "ESSAY" ? (
              <textarea
                value={text}
                disabled={startedFeedback}
                onChange={(e) => setText(e.target.value)}
                placeholder="اكتب إجابتك المقالية هنا…"
                dir={inputDir}
                className="field min-h-[140px]"
              />
            ) : question.type === "CALCULATION" || question.mathInput ? (
              // إدخال رياضيّ بلوحة المعادلات (يُخزَّن LaTeX مغلّفاً بـ $…$).
              <MathAnswerInput
                value={text}
                onChange={setText}
                disabled={startedFeedback}
                layout={question.mathLayout ?? "math"}
                customSymbols={question.customKeyboard}
              />
            ) : (
              <input
                type="text"
                value={text}
                disabled={startedFeedback}
                onChange={(e) => setText(e.target.value)}
                placeholder="اكتب إجابتك هنا…"
                dir={inputDir}
                className="field"
              />
            )
          ) : (
            <div className="space-y-2">
              {question.options.map((o) => (
                <label
                  key={o.id}
                  dir="auto"
                  className={`flex cursor-pointer items-center gap-3 rounded-xl border p-3 transition ${
                    selected === o.id
                      ? "border-primary bg-primary-light"
                      : "border-line hover:border-primary/40"
                  }`}
                >
                  <input
                    type="radio"
                    name="opt"
                    value={o.id}
                    checked={selected === o.id}
                    disabled={startedFeedback}
                    onChange={() => setSelected(o.id)}
                    className="accent-primary"
                  />
                  {o.label !== o.content && (
                    <span className="font-medium text-ink/80">
                      {displayOptionLabel(o.label, question.options.indexOf(o), questionLang(question, hint))}.
                    </span>
                  )}
                  <span>
                    <MathText text={displayOptionContent(o.content, question.type, questionLang(question, hint))} />
                  </span>
                </label>
              ))}
            </div>
          )}
        </div>

        {!startedFeedback && (
          <div className="space-y-2">
            {skipNote && (
              <p className="rounded-xl bg-gold/15 p-3 text-sm text-gold">
                {skipNote}
              </p>
            )}
            {reviewMode && (
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => void navigate(-1)}
                  disabled={!reviewItems || question.index <= 1}
                  className="rounded-xl border border-line px-4 py-2.5 text-sm font-medium hover:bg-ink/5 disabled:opacity-40"
                >
                  → السابق
                </button>
                <button
                  type="button"
                  onClick={() => toggleFlag(question.nodeId)}
                  aria-pressed={flags.has(question.nodeId)}
                  className={`rounded-xl border px-3 py-2.5 text-sm font-medium ${
                    flags.has(question.nodeId)
                      ? "border-amber-400 bg-amber-50 text-amber-900"
                      : "border-line hover:bg-ink/5"
                  }`}
                >
                  {flags.has(question.nodeId) ? "🚩 معلَّم للمراجعة" : "علّم للمراجعة"}
                </button>
                <button
                  type="button"
                  onClick={() => void navigate(1)}
                  disabled={!reviewItems || question.index >= question.total}
                  className="rounded-xl border border-line px-4 py-2.5 text-sm font-medium hover:bg-ink/5 disabled:opacity-40"
                >
                  التالي ←
                </button>
              </div>
            )}
            <div className="flex flex-col gap-2 sm:flex-row">
              <button
                onClick={requestSubmit}
                disabled={!canSubmit}
                className="btn-primary w-full sm:w-auto"
              >
                {reviewMode ? "حفظ الإجابة" : "إرسال الإجابة"}
              </button>
              {!reviewMode && (
                <button
                  onClick={() => void skip()}
                  type="button"
                  className="w-full rounded-xl border border-line px-5 py-3 font-medium hover:bg-ink/5 sm:w-auto"
                >
                  تخطٍّ مؤقّت
                </button>
              )}
              {reviewMode && (
                <>
                  <button
                    onClick={() => void (canSubmit ? submit({ thenReview: true }) : openReview())}
                    type="button"
                    className="w-full rounded-xl border border-primary px-5 py-3 font-medium text-primary hover:bg-primary-light sm:w-auto"
                  >
                    قائمة الأسئلة
                  </button>
                  <button
                    onClick={() => setConfirm("final")}
                    type="button"
                    className="w-full rounded-xl border border-red-300 px-5 py-3 font-medium text-red-800 hover:bg-red-50 sm:w-auto"
                  >
                    تسليم نهائي
                  </button>
                </>
              )}
            </div>
            <p className="text-xs text-ink/50">
              {reviewMode
                ? "تنقّل بالأسهم بين الأسئلة (تُحفَظ إجابتك الحالية تلقائياً)، وسلّم نهائياً في أي وقت."
                : "التخطّي ينقلك للسؤال التالي، وتعود للأسئلة المتخطّاة في آخر الاختبار."}
            </p>
            <div className="pt-1 text-left">
              <ReportButton
                key={question.nodeId}
                sessionId={sessionId}
                nodeId={question.nodeId}
              />
            </div>
          </div>
        )}

        {confirm === "final" && (
          <ConfirmDialog
            title="التسليم النهائي؟"
            body={
              pendingUnanswered
                ? `لديك ${pendingUnanswered} ${pendingUnanswered === 1 ? "سؤال" : "أسئلة"} غير مُجاب (تُحسب صفراً). ${canSubmit ? "ستُحفَظ إجابتك الحالية. " : ""}بعد التسليم لا يمكنك تعديل أي إجابة.`
                : `${canSubmit ? "ستُحفَظ إجابتك الحالية. " : ""}بعد التسليم ينتهي الاختبار ولا يمكنك تعديل أي إجابة.`
            }
            confirmLabel="نعم، سلّم الاختبار"
            cancelLabel="العودة للسؤال"
            busy={finishing}
            onConfirm={() => void (canSubmit ? submit({ thenFinal: true }) : finalSubmit())}
            onCancel={() => setConfirm(null)}
          />
        )}

        {confirm === "last" && (
          <ConfirmDialog
            title="هذا آخر سؤال"
            body="بعد إرسال إجابتك ينتهي الاختبار فوراً ولا يمكنك تعديل أي إجابة."
            confirmLabel="إرسال وإنهاء الاختبار"
            cancelLabel="العودة للسؤال"
            onConfirm={() => {
              setConfirm(null);
              void submit();
            }}
            onCancel={() => setConfirm(null)}
          />
        )}

        {startedFeedback && reveal && (
          <FeedbackCard
            reveal={reveal}
            gender={gender}
            isLast={pendingFinish}
            onNext={goNext}
          />
        )}
      </div>
    );
  }

  return null;
}


// زرّ «الإبلاغ عن خطأ» — حالته الخاصّة، يُعاد تركيبه لكل سؤال (key=nodeId).
function ReportButton({
  sessionId,
  nodeId,
}: {
  sessionId: string;
  nodeId: string;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [err, setErr] = useState("");

  async function send() {
    setBusy(true);
    setErr("");
    const res = await fetch("/api/student/reports", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId, nodeId, reason }),
    });
    setBusy(false);
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setErr(d.error ?? "تعذّر الإرسال.");
      return;
    }
    setDone(true);
    setOpen(false);
  }

  if (done) {
    return (
      <p className="text-xs text-primary-dark">
        شكراً، تمّ إبلاغ المدرّس بملاحظتك.
      </p>
    );
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="text-xs text-ink/50 transition hover:text-red-600 hover:underline"
      >
        🚩 الإبلاغ عن خطأ في السؤال
      </button>
    );
  }

  return (
    <div className="space-y-2 rounded-xl border border-line p-3 text-right">
      <textarea
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder="صف الخطأ (خيار غير صحيح، صياغة غامضة، معلومة خاطئة…)"
        className="field min-h-[64px] text-sm"
      />
      {err && <p className="text-sm text-red-600">{err}</p>}
      <div className="flex gap-2">
        <button
          onClick={send}
          disabled={busy || reason.trim().length < 3}
          className="btn-primary px-3 py-1 text-sm"
        >
          إرسال البلاغ
        </button>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="text-sm text-ink/60 hover:underline"
        >
          إلغاء
        </button>
      </div>
    </div>
  );
}

function FeedbackCard({
  reveal,
  gender,
  isLast,
  onNext,
}: {
  reveal: Reveal;
  gender: Gender;
  isLast: boolean;
  onNext: () => void;
}) {
  const praise = gender === "FEMALE" ? "أحسنتِ" : "أحسنتَ";

  // إجابة تخضع لمراجعة المدرّس (قصيرة/مقالية).
  if (reveal.needsReview) {
    return (
      <div className="card border-r-4 border-r-gold p-5">
        <p className="font-display text-lg font-bold text-gold">
          تمّ استلام إجابتك
        </p>
        <p className="mt-1 text-sm text-ink/70">
          يراجعها المدرّس ويعتمد الدرجة لاحقاً.
        </p>
        <button onClick={onNext} className="btn-primary mt-4">
          {isLast ? "عرض النتيجة" : "السؤال التالي"}
        </button>
      </div>
    );
  }

  return (
    <div
      className={`card border-r-4 p-5 ${
        reveal.isCorrect ? "border-r-primary" : "border-r-red-500"
      }`}
    >
      <p
        className={`font-display text-lg font-bold ${
          reveal.isCorrect ? "text-primary-dark" : "text-red-600"
        }`}
      >
        {reveal.isCorrect ? `${praise}! إجابة صحيحة` : "إجابة غير صحيحة"}
        <span className="mr-2 text-sm font-normal text-ink/50">
          ({reveal.scoreEarned} / {reveal.points})
        </span>
      </p>

      {!reveal.isCorrect && reveal.correctOptions.length > 0 && (
        <p className="mt-2 text-sm">
          الإجابة الصحيحة:{" "}
          <span className="font-medium">
            {reveal.correctOptions.map((o, i) => (
              <span key={i}>
                {i > 0 && "، "}
                <MathText text={o.content} />
              </span>
            ))}
          </span>
        </p>
      )}
      {!reveal.isCorrect && reveal.acceptedAnswers.length > 0 && (
        <p className="mt-2 text-sm">
          الإجابة النموذجية:{" "}
          <span className="font-medium">
            <MathText text={reveal.acceptedAnswers[0]} />
          </span>
        </p>
      )}
      {reveal.explanation && (
        <p dir="auto" className="mt-2 text-sm leading-relaxed text-ink/70">
          <MathText text={reveal.explanation} />
        </p>
      )}

      <button onClick={onNext} className="btn-primary mt-4">
        {isLast ? "عرض النتيجة" : "السؤال التالي"}
      </button>
    </div>
  );
}

function ResultView({
  result,
  hint,
  onReload,
}: {
  result: ResultData;
  hint: Lang | null;
  onReload: () => void;
}) {
  const pct = result.percentage;
  const tone = pct >= 50 ? "text-primary-dark" : "text-red-600";
  const pending = result.items.some((it) => it.needsReview);
  return (
    <div className="space-y-5">
      <div className="card p-6 text-center">
        <p className="text-ink/60">«{result.quizTitle}»</p>
        {pending ? (
          <>
            <p className="my-3 font-display text-2xl font-bold text-gold">
              تمّ تسليم إجاباتك ✓
            </p>
            <p className="text-sm leading-relaxed text-ink/70">
              يحتوي اختبارك أسئلة تحتاج تصحيح المدرّس.{" "}
              <span className="font-bold">نتيجتك غير نهائية</span> وستظهر بعد
              اعتماد المدرّس للتصحيح. لا داعي للقلق.
            </p>
          </>
        ) : (
          <>
            <p className="text-ink/60">نتيجتك</p>
            <p className={`my-2 font-display text-5xl font-bold ${tone}`}>
              {pct}%
            </p>
            <p className="text-sm text-ink/60">
              {result.totalScore} من {result.maxPossibleScore} درجة
              {result.status === "TIMED_OUT" && " · انتهى الوقت"}
            </p>
          </>
        )}
      </div>

      {!pending && result.teacherFeedback && (
        <div className="rounded-2xl border border-gold/40 bg-gold/10 p-4 text-sm leading-relaxed">
          <p className="mb-1 font-medium text-gold">💬 ملاحظة مدرّسك</p>
          <p className="whitespace-pre-wrap">{result.teacherFeedback}</p>
        </div>
      )}

      {!pending && result.sessionId && (
        <StudentMessageBox
          sessionId={result.sessionId}
          past={result.messages ?? []}
          onSent={onReload}
        />
      )}

      {!pending && result.quizId && (
        <div className="flex flex-wrap gap-2 print:hidden">
          <PrintButton />
          {pct >= CERTIFICATE_THRESHOLD && (
            <a
              href={`/student/certificate/${result.quizId}`}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-xl border border-gold px-4 py-2 text-sm font-medium text-gold hover:bg-gold/10"
            >
              🏅 شهادة تقدير
            </a>
          )}
          <StudentArchiveToggle
            quizId={result.quizId}
            archived={result.archived ?? false}
          />
        </div>
      )}

      {result.sessionId && result.appealable && (
        <div className="card p-5 print:hidden">
          <h3 className="mb-2 font-display font-semibold">
            اعتراض على التصحيح
          </h3>
          <AppealBox
            sessionId={result.sessionId}
            appealable={result.appealable}
            appeal={result.appeal ?? null}
          />
        </div>
      )}

      <h3 className="font-display text-lg font-bold">المراجعة</h3>
      <div className="space-y-3">
        {result.items.map((it) => (
          <div
            key={it.index}
            className={`card border-r-4 p-4 ${
              it.isCancelled
                ? "border-r-ink/20 opacity-70"
                : it.needsReview
                ? "border-r-gold"
                : it.isCorrect
                ? "border-r-primary"
                : "border-r-red-500"
            }`}
          >
            <div className="mb-2 flex items-start justify-between gap-2">
              <p dir={paragraphDir(questionLang(it, hint))} className="font-medium leading-relaxed">
                {it.index}. <MathText text={it.content} />
              </p>
              {it.isCancelled ? (
                <span className="shrink-0 rounded-full bg-ink/10 px-2 py-0.5 text-xs font-medium text-ink/50">
                  مُلغى — لا يُحتسب
                </span>
              ) : it.needsReview ? (
                <span className="shrink-0 rounded-full bg-gold/15 px-2 py-0.5 text-xs font-medium text-gold">
                  بانتظار التصحيح
                </span>
              ) : (
                <span
                  className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${
                    it.isCorrect
                      ? "bg-primary text-white"
                      : "bg-red-100 text-red-700"
                  }`}
                >
                  {it.isCorrect ? "صحيحة" : "خاطئة"}
                </span>
              )}
            </div>

            {it.options.length > 0 ? (
              <ul className="space-y-1 text-sm">
                {it.options.map((o) => (
                  <li
                    key={o.id}
                    className={`rounded-lg px-2 py-1 ${
                      o.isCorrect
                        ? "bg-primary-light text-primary-dark"
                        : o.selected
                        ? "bg-red-50 text-red-700"
                        : "text-ink/70"
                    }`}
                  >
                    {o.label !== o.content &&
                      `${displayOptionLabel(o.label, it.options.indexOf(o), questionLang(it, hint))}. `}
                    <MathText text={displayOptionContent(o.content, it.type, questionLang(it, hint))} />
                    {o.isCorrect && " ✓"}
                    {o.selected && !o.isCorrect && " — إجابتك"}
                  </li>
                ))}
              </ul>
            ) : (
              <div className="text-sm">
                <p>
                  إجابتك:{" "}
                  <span className={it.isCorrect ? "text-primary-dark" : "text-red-600"}>
                    {it.textAnswer ? <MathText text={it.textAnswer} /> : "—"}
                  </span>
                </p>
                {!it.isCorrect && it.acceptedAnswers.length > 0 && (
                  <p className="text-ink/70">
                    النموذجية: <MathText text={it.acceptedAnswers[0]} />
                  </p>
                )}
              </div>
            )}

            {it.explanation && (
              <p dir="auto" className="mt-2 text-sm leading-relaxed text-ink/60">
                <MathText text={it.explanation} />
              </p>
            )}
          </div>
        ))}
      </div>

      <Link href="/student/quizzes" className="btn-primary print:hidden">
        العودة لاختباراتي
      </Link>
    </div>
  );
}

"use client";
// src/components/teacher/CancelQuestionPanel.tsx
// إلغاء سؤال فيه خطأ لا يُصلَح بتعديل الإجابة (أو إعادة تفعيله) من صفحة تعديله، دون انتظار بلاغ من طالب.
// الخادم (`POST /api/teacher/questions/[id]/cancel`) يستبعده من الدرجات ويعيد حساب الجلسات المنتهية ويشعر الطلاب.
import { useState } from "react";
import { useRouter } from "next/navigation";
import ConfirmButton from "@/components/ConfirmButton";

export default function CancelQuestionPanel({
  questionId,
  cancelled,
  quizzes,
  students,
}: {
  questionId: string;
  cancelled: boolean;
  /** عدد الاختبارات التي يردّ فيها السؤال. */
  quizzes: number;
  /** عدد الطلاب الذين لهم نتيجة منتهية على تلك الاختبارات. */
  students: number;
}) {
  const router = useRouter();
  const [error, setError] = useState("");

  async function apply(next: boolean) {
    setError("");
    const res = await fetch(`/api/teacher/questions/${questionId}/cancel`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isCancelled: next }),
    });
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setError(d.error ?? "تعذّر التنفيذ.");
      return;
    }
    router.refresh();
  }

  const usage =
    quizzes === 0
      ? "لا يردّ هذا السؤال في أي اختبار بعد."
      : `يردّ في ${quizzes} ${quizzes === 1 ? "اختبار" : "اختبارات"}` +
        (students > 0 ? ` ولـ${students} ${students === 1 ? "طالب" : "طلاب"} نتيجة منتهية عليه.` : " ولا نتائج منتهية عليه بعد.");

  return (
    <div
      className={`card mt-5 max-w-2xl space-y-3 p-5 ${cancelled ? "border-red-300 bg-red-50/60" : ""}`}
    >
      {cancelled ? (
        <>
          <h3 className="font-display font-semibold text-red-800">هذا السؤال مُلغى</h3>
          <p className="text-sm leading-relaxed text-ink/70">
            مُستبعَد من درجات كل الاختبارات التي يردّ فيها، فلا يُحسب للطلاب ولا عليهم. {usage}
          </p>
          <ConfirmButton
            onConfirm={() => apply(false)}
            label="إعادة تفعيل السؤال"
            message="تُعاد درجات الطلاب كما لو لم يُلغَ السؤال. متابعة؟"
            confirmLabel="نعم، أعِد تفعيله"
            danger={false}
            className="rounded-xl border border-primary px-4 py-2 text-sm font-medium text-primary hover:bg-primary-light"
          />
        </>
      ) : (
        <>
          <h3 className="font-display font-semibold">إلغاء السؤال</h3>
          <p className="text-sm leading-relaxed text-ink/70">
            إن كان فيه خطأ لا يُصلَح بتعديل إجابته: يُستبعد من درجات كل الاختبارات التي يردّ فيها (لا يُحسب للطلاب ولا
            عليهم)، وتُعاد درجات من أدّوه ويصلهم إشعار، وتُغلَق بلاغاته المفتوحة. يمكنك التراجع بإعادة تفعيله. {usage}
          </p>
          <ConfirmButton
            onConfirm={() => apply(true)}
            label="إلغاء السؤال…"
            message={
              students > 0
                ? `إلغاء السؤال يعيد درجات ${students} ${students === 1 ? "طالب" : "طلاب"} ويصلهم إشعار. متابعة؟`
                : "إلغاء السؤال واستبعاده من الدرجات. متابعة؟"
            }
            confirmLabel="نعم، ألغِ السؤال"
            className="rounded-xl border border-red-300 px-4 py-2 text-sm font-medium text-red-800 hover:bg-red-50"
          />
        </>
      )}
      {error && <p className="text-sm text-red-600">{error}</p>}
    </div>
  );
}

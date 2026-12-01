"use client";
// src/components/teacher/DeleteResultButton.tsx
// المدرّس يحذف نتيجة محاولة طالب (انقطاع إنترنت/تسليم بالغلط) ليُعيد الاختبار، بتأكيد صريح.
import { useState } from "react";
import { useRouter } from "next/navigation";
import ConfirmButton from "@/components/ConfirmButton";

export default function DeleteResultButton({
  sessionId,
  studentName,
  windowClosed = false,
  redirectTo,
}: {
  sessionId: string;
  studentName: string;
  /** نافذة إتاحة الاختبار انتهت: لن يستطيع الطالب إعادته حتى يمدّدها المدرّس. */
  windowClosed?: boolean;
  /** بعد الحذف من صفحة المراجعة (الجلسة لم تعد موجودة): ارجع إلى هذه الصفحة. */
  redirectTo?: string;
}) {
  const router = useRouter();
  const [error, setError] = useState("");

  async function remove() {
    setError("");
    const res = await fetch(`/api/teacher/sessions/${sessionId}`, { method: "DELETE" });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(d.error ?? "تعذّر حذف النتيجة.");
      return;
    }
    if (redirectTo) router.push(redirectTo);
    router.refresh();
  }

  return (
    <span className="inline-flex flex-col gap-1">
      <ConfirmButton
        onConfirm={remove}
        label="حذف النتيجة"
        message={
          `حذف هذه النتيجة لـ«${studentName}» وإجاباتها؟ يستطيع إعادة الاختبار ويصله إشعار. لا يمكن التراجع.` +
          (windowClosed ? " تنبيه: نافذة الاختبار انتهت، فلن يستطيع إعادته حتى تمدّدها." : "")
        }
        confirmLabel="نعم، احذفها"
        className="text-xs text-red-800 hover:underline"
      />
      {error && <span className="text-xs text-red-700">{error}</span>}
    </span>
  );
}

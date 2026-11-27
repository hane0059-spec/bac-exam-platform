"use client";
// src/components/teacher/LinkStudentPanel.tsx
// «إضافة طالب موجود برمزه»: المدرّس يُدخل الرمز والمادة، والطالب يوافق من حسابه. + طلباته القائمة.
import { useState } from "react";
import { useRouter } from "next/navigation";
import type { TeacherLinkRow } from "@/lib/linkRequest";

const MESSAGES: Record<string, string> = {
  sent: "سُجِّل الطلب. إن كان الرمز صحيحاً سيصل الطالبَ طلبٌ في حسابه، ويظهر في قائمتك عند موافقته.",
  pending: "طلبك لهذا الرمز قيد الانتظار أصلاً.",
  enrolled: "هذا طالبك أصلاً، فسُجِّل في المادة مباشرةً.",
  already: "هذا الطالب مسجَّل عندك في هذه المادة أصلاً.",
};

export default function LinkStudentPanel({
  subjects,
  requests,
}: {
  subjects: { id: string; name: string }[];
  requests: TeacherLinkRow[];
}) {
  const router = useRouter();
  const [code, setCode] = useState("");
  const [subjectId, setSubjectId] = useState(subjects[0]?.id ?? "");
  const [groupName, setGroupName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");

  async function send(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setNote("");
    const res = await fetch("/api/teacher/students/link", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code, subjectId, groupName }),
    });
    const d = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setError(d.error ?? "تعذّر إرسال الطلب.");
      return;
    }
    setNote(MESSAGES[d.status] ?? "تمّ.");
    setCode("");
    router.refresh();
  }

  async function cancel(r: TeacherLinkRow) {
    setError("");
    setNote("");
    const res = await fetch(
      `/api/teacher/students/link?code=${encodeURIComponent(r.code)}&subjectId=${encodeURIComponent(r.subjectId)}`,
      { method: "DELETE" }
    );
    if (!res.ok) {
      setError("تعذّر إلغاء الطلب.");
      return;
    }
    router.refresh();
  }

  if (subjects.length === 0) return null;

  return (
    <details className="card mb-4 p-0" open={requests.length > 0}>
      <summary className="cursor-pointer list-none px-4 py-3 font-medium">
        إضافة طالب موجود برمزه
        <span className="mr-2 text-sm font-normal text-ink/60">
          (طالب له حساب أصلاً — لا تُنشئ له حساباً ثانياً)
        </span>
      </summary>
      <div className="space-y-3 border-t border-line p-4">
        <form onSubmit={send} className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col text-sm">
            رمز الطالب
            <input
              className="field mt-1 !w-36"
              dir="ltr"
              placeholder="S-1002"
              required
              maxLength={30}
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          </label>
          <label className="flex flex-col text-sm">
            المادة
            <select className="field mt-1" value={subjectId} onChange={(e) => setSubjectId(e.target.value)}>
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col text-sm">
            المجموعة (اختياري)
            <input
              className="field mt-1 !w-40"
              maxLength={60}
              value={groupName}
              onChange={(e) => setGroupName(e.target.value)}
            />
          </label>
          <button type="submit" className="btn-primary" disabled={busy}>
            {busy ? "…يُرسَل" : "إرسال الطلب"}
          </button>
        </form>
        {error && <p className="text-sm text-red-600">{error}</p>}
        {note && <p className="rounded-xl bg-primary-light p-3 text-sm text-primary-dark">{note}</p>}
        {requests.length > 0 && (
          <ul className="space-y-2">
            {requests.map((r) => (
              <li
                key={`${r.code}-${r.subjectId}`}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line px-3 py-2 text-sm"
              >
                <span>
                  <span dir="ltr" className="font-medium">
                    {r.code}
                  </span>{" "}
                  • {r.subjectName}
                </span>
                {r.status === "pending" ? (
                  <span className="flex items-center gap-3">
                    <span className="text-ink/60">بانتظار الموافقة</span>
                    <button type="button" onClick={() => cancel(r)} className="text-red-500 hover:underline">
                      إلغاء
                    </button>
                  </span>
                ) : (
                  <span className="text-red-500">لم تتمّ الموافقة</span>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </details>
  );
}

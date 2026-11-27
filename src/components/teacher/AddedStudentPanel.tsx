"use client";
// src/components/teacher/AddedStudentPanel.tsx
// لطالب لم يُنشئه هذا المدرّس: ضبط مجموعته في موادّه، وإزالته من قائمته (بلا حذف الحساب ولا تعديل بياناته).
import { useState } from "react";
import { useRouter } from "next/navigation";

export default function AddedStudentPanel({
  studentId,
  studentName,
  enrollments,
}: {
  studentId: string;
  studentName: string;
  enrollments: { subjectId: string; subjectName: string; groupName: string }[];
}) {
  const router = useRouter();
  const [draft, setDraft] = useState<Record<string, string>>(
    Object.fromEntries(enrollments.map((e) => [e.subjectId, e.groupName]))
  );
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  async function saveGroup(subjectId: string) {
    setError("");
    setBusy(subjectId);
    const res = await fetch(`/api/teacher/students/${studentId}/enrollments`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ subjectId, groupName: draft[subjectId] ?? "" }),
    });
    setBusy("");
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setError(d.error ?? "تعذّر حفظ المجموعة.");
      return;
    }
    router.refresh();
  }

  async function remove() {
    if (
      !confirm(
        `إزالة «${studentName}» من قائمتك؟ يُلغى تسجيله عندك وإسناداتك التي لم يؤدِّها. حسابه ونتائجه تبقى.`
      )
    )
      return;
    setError("");
    setBusy("remove");
    const res = await fetch(`/api/teacher/students/${studentId}/link`, { method: "DELETE" });
    if (!res.ok) {
      setBusy("");
      const d = await res.json().catch(() => ({}));
      setError(d.error ?? "تعذّرت الإزالة.");
      return;
    }
    router.push("/teacher/students");
    router.refresh();
  }

  return (
    <div className="card mb-4 space-y-3 p-4">
      <p className="text-sm text-ink/60">
        هذا الحساب أنشأه غيرك: بياناته وكلمة سرّه يعدّلها منشئ الحساب أو المدير.
      </p>
      {error && <p className="text-sm text-red-600">{error}</p>}
      {enrollments.map((e) => (
        <div key={e.subjectId} className="flex flex-wrap items-center gap-2">
          <span className="text-sm">{e.subjectName}</span>
          <input
            className="field !w-44 !py-1 text-sm"
            maxLength={60}
            aria-label={`مجموعة الطالب في ${e.subjectName}`}
            placeholder="المجموعة (اختياري)"
            value={draft[e.subjectId] ?? ""}
            onChange={(ev) => setDraft((d) => ({ ...d, [e.subjectId]: ev.target.value }))}
          />
          <button
            className="rounded-lg bg-primary-light px-3 py-1 text-sm text-primary-dark transition hover:bg-primary hover:text-white disabled:opacity-40"
            disabled={busy === e.subjectId || (draft[e.subjectId] ?? "") === e.groupName}
            onClick={() => saveGroup(e.subjectId)}
          >
            حفظ
          </button>
        </div>
      ))}
      <button className="text-sm text-red-500 hover:underline disabled:opacity-50" disabled={busy === "remove"} onClick={remove}>
        إزالة من قائمتي
      </button>
    </div>
  );
}

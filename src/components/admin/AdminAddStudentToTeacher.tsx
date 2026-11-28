"use client";
// src/components/admin/AdminAddStudentToTeacher.tsx
// المدير: إضافة طالب موجود (برمزه) إلى هذا المدرّس من صفحة حسابه.
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

export default function AdminAddStudentToTeacher({
  teacherId,
  subjects,
}: {
  teacherId: string;
  subjects: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [code, setCode] = useState("");
  const [subjectId, setSubjectId] = useState(subjects[0]?.id ?? "");
  const [groupName, setGroupName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [added, setAdded] = useState<{ studentId: string; name: string; code: string } | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setAdded(null);
    const res = await fetch(`/api/admin/teachers/${teacherId}/students`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code, subjectId, groupName }),
    });
    const d = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setError(d.error ?? "تعذّرت الإضافة.");
      return;
    }
    setAdded(d);
    setCode("");
    router.refresh();
  }

  return (
    <div className="card max-w-2xl space-y-3 p-6">
      <h3 className="font-display font-semibold">إضافة طالب موجود إلى هذا المدرّس</h3>
      {subjects.length === 0 ? (
        <p className="text-sm text-ink/60">حدّد موادّ المدرّس واحفظها أولاً.</p>
      ) : (
        <>
          <p className="text-sm text-ink/60">
            أدخل رمز الطالب فيُسجَّل عند المدرّس مباشرةً، بالحساب وكلمة السرّ نفسيهما.
          </p>
          <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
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
              {busy ? "…يُضاف" : "إضافة"}
            </button>
          </form>
        </>
      )}
      {error && <p className="text-sm text-red-600">{error}</p>}
      {added && (
        <p className="rounded-xl bg-primary-light p-3 text-sm text-primary-dark">
          أُضيف «{added.name}» (<span dir="ltr">{added.code}</span>).{" "}
          <Link href={`/admin/students/${added.studentId}/edit`} className="underline">
            عرض الطالب
          </Link>
        </p>
      )}
    </div>
  );
}

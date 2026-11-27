"use client";
// src/components/student/LinkRequests.tsx
// طلبات المدرّسين إضافة الطالب إلى طلابهم: قبول أو رفض.
import { useState } from "react";
import { useRouter } from "next/navigation";
import type { StudentLinkRow } from "@/lib/linkRequest";

export default function LinkRequests({ requests }: { requests: StudentLinkRow[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  if (requests.length === 0) return null;

  async function respond(r: StudentLinkRow, accept: boolean) {
    setError("");
    setBusy(`${r.teacherId}-${r.subjectId}`);
    const res = await fetch("/api/student/link-requests", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ teacherId: r.teacherId, subjectId: r.subjectId, accept }),
    });
    setBusy("");
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      setError(d.error ?? "تعذّر تنفيذ طلبك.");
    }
    router.refresh();
  }

  return (
    <div className="card mb-4 space-y-3 border-gold/40 p-4">
      <h2 className="font-display text-lg font-semibold">طلبات إضافة من مدرّسين</h2>
      <p className="text-sm text-ink/60">
        وافق فقط على مدرّس تعرفه. بعد الموافقة يستطيع إسناد اختبارات إليك ورؤية نتائج اختباراته.
      </p>
      {error && <p className="text-sm text-red-600">{error}</p>}
      <ul className="space-y-2">
        {requests.map((r) => {
          const id = `${r.teacherId}-${r.subjectId}`;
          return (
            <li key={id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line p-3">
              <span className="text-sm">
                {r.teacherLabel} <span className="font-medium">{r.teacherName}</span> • مادة {r.subjectName}
              </span>
              <span className="flex gap-2">
                <button className="btn-primary" disabled={busy === id} onClick={() => respond(r, true)}>
                  موافقة
                </button>
                <button
                  className="rounded-xl border border-line px-4 py-2 text-sm font-medium hover:bg-ink/5 disabled:opacity-50"
                  disabled={busy === id}
                  onClick={() => respond(r, false)}
                >
                  رفض
                </button>
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

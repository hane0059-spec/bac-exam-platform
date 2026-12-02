"use client";
// src/components/admin/ExternalImport.tsx
// المدير: استيراد طلاب خارجيين من CSV/xlsx وإسناد اختبار منشور لهم.
import { useState } from "react";
import { buildCredentialCardsHtml } from "@/lib/credentialCards";
import { printHtmlInHiddenFrame } from "@/lib/printHtml";

const HEADERS = [
  "الاسم الأول",
  "الاسم الأخير",
  "اسم الأب",
  "اسم الأم",
  "الجنس",
  "الصفّ",
  "البريد",
  "هاتف الطالب",
  "هاتف ولي الأمر",
  "العنوان",
  "كلمة السرّ",
  "المجموعة",
  "رمز الطالب",
];

interface Quiz {
  id: string;
  title: string;
  teacherName: string;
  subjectName: string;
}
interface Grade {
  id: string;
  name: string;
}
interface Created {
  name: string;
  studentCode: string;
  password: string;
  email: string;
  group?: string;
  grade?: string;
}
interface Result {
  quizTitle: string;
  created: Created[];
  reused: { name: string; identifier: string }[];
  linked?: { row: number; code: string; status: "sent" | "pending" | "enrolled" | "already" }[];
  errors: { row: number; reason: string }[];
}

const LINK_STATUS_LABEL: Record<string, string> = {
  sent: "أُرسل الطلب — بانتظار موافقة الطالب",
  pending: "طلب سابق ما زال بانتظار الموافقة",
  enrolled: "طالبك أصلاً — سُجِّل في المادة",
  already: "مسجَّل في هذه المادة سابقاً",
};

export default function ExternalImport({
  quizzes,
  grades,
  subjects,
  endpoint = "/api/admin/external-import",
  printInfo,
}: {
  quizzes?: Quiz[];
  grades: Grade[];
  /** للمدرّس: مادة يُسجَّل فيها الطلاب المستوردون (إجبارية عند تمريرها). */
  subjects?: { id: string; name: string }[];
  endpoint?: string;
  /** لطباعة بطاقات الدخول: اسم المنصّة واسم المدرّس (اختياري). */
  printInfo?: { brandName: string; teacherName?: string };
}) {
  const showQuizSelect = Array.isArray(quizzes);
  const [subjectId, setSubjectId] = useState(subjects?.[0]?.id ?? "");
  const [groupName, setGroupName] = useState("");
  const [quizId, setQuizId] = useState("");
  const [gradeId, setGradeId] = useState(grades[0]?.id ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Result | null>(null);

  async function submit() {
    setError("");
    setResult(null);
    if (!file) {
      setError("اختر ملفاً.");
      return;
    }
    setBusy(true);
    const fd = new FormData();
    fd.append("file", file);
    if (showQuizSelect) fd.append("quizId", quizId);
    if (subjects) {
      fd.append("subjectId", subjectId);
      fd.append("groupName", groupName);
    }
    fd.append("defaultGradeId", gradeId);
    const res = await fetch(endpoint, {
      method: "POST",
      body: fd,
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setError(data.error ?? "تعذّر الاستيراد.");
      return;
    }
    setResult(data as Result);
  }

  function printCards(rows: Created[]) {
    const subj = subjects?.find((s) => s.id === subjectId)?.name;
    const html = buildCredentialCardsHtml(
      rows.map((r) => ({
        name: r.name,
        studentCode: r.studentCode,
        password: r.password,
        group: r.group || undefined,
        grade: r.grade || undefined,
      })),
      {
        brandName: printInfo?.brandName ?? "إتقان",
        teacherName: printInfo?.teacherName,
        loginUrl: `${window.location.origin}/login?role=STUDENT`,
        contextLine: subj ? `المادة: ${subj}` : undefined,
      }
    );
    printHtmlInHiddenFrame(html);
  }

  async function exportCredentials(rows: Created[]) {
    const res = await fetch("/api/admin/external-import/export", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rows }),
    });
    if (!res.ok) {
      setError("تعذّر تصدير بيانات الدخول.");
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "student_credentials.xlsx";
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-5">
      {
        <div className="card space-y-4 p-6">
          <div className="grid gap-3 sm:grid-cols-2">
            {showQuizSelect && (
              <div>
                <label className="mb-1 block text-sm font-medium">
                  الإسناد (اختياري)
                </label>
                <select
                  className="field"
                  value={quizId}
                  onChange={(e) => setQuizId(e.target.value)}
                >
                  <option value="">— بدون إسناد (يدخلون برمز الاختبار) —</option>
                  {quizzes!.map((q) => (
                    <option key={q.id} value={q.id}>
                      {q.title} — {q.teacherName} ({q.subjectName})
                    </option>
                  ))}
                </select>
              </div>
            )}
            {subjects && (
              <div>
                <label className="mb-1 block text-sm font-medium">
                  تسجيلهم في مادة
                </label>
                <select
                  className="field"
                  value={subjectId}
                  onChange={(e) => setSubjectId(e.target.value)}
                >
                  {subjects.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {subjects && (
              <div>
                <label className="mb-1 block text-sm font-medium">
                  المجموعة الافتراضية (لمن لا مجموعة له في الملف)
                </label>
                <input
                  className="field"
                  maxLength={60}
                  placeholder="مثل: مجموعة أ"
                  value={groupName}
                  onChange={(e) => setGroupName(e.target.value)}
                />
              </div>
            )}
            <div>
              <label className="mb-1 block text-sm font-medium">
                الصفّ الافتراضي (عند غياب عمود الصفّ)
              </label>
              <select
                className="field"
                value={gradeId}
                onChange={(e) => setGradeId(e.target.value)}
              >
                {grades.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-sm font-medium">
              ملف الطلاب (Excel ‏.xlsx)
            </label>
            <input
              type="file"
              accept=".xlsx"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              className="block w-full text-sm"
            />
          </div>

          <div className="rounded-xl bg-ink/5 p-3 text-xs leading-relaxed text-ink/70">
            <p className="mb-1 font-medium">ترتيب الأعمدة (صفّ عناوين أول):</p>
            <p dir="rtl">{HEADERS.join(" | ")}</p>
            <p className="mt-1">
              الإجباري: الاسم الأول، الأخير، اسم الأب، الجنس (ذكر/أنثى). الباقي
              اختياري. كلمة السرّ تُولَّد تلقائياً إن تُركت فارغة.{subjects &&
                " عمود «المجموعة» يضع كل طالب في مجموعته؛ وإن تُرك فارغاً تُطبَّق المجموعة المكتوبة أعلاه."}
              {subjects &&
                " عمود «رمز الطالب» (الأخير): لطالب لديه حساب في المنصّة — اكتب رمزه فقط (مثل S-1002 أو 1002) واترك بقيّة أعمدة السطر فارغة، فيُرسَل له طلب إضافة ولا يُضاف إلا بموافقته."}
            </p>
            <div className="mt-2">
              <a
                href="/student_import_template.xlsx"
                className="text-primary hover:underline"
              >
                تنزيل قالب Excel
              </a>
            </div>
            <p className="mt-1 text-ink/50">
              املأ القالب واحفظه بصيغة Excel (xlsx) وارفعه.
            </p>
          </div>

          {error && (
            <p className="rounded-xl bg-red-50 p-3 text-sm text-red-600">
              {error}
            </p>
          )}

          <button onClick={submit} disabled={busy} className="btn-primary">
            {busy ? "جارٍ الاستيراد…" : "استيراد"}
          </button>
        </div>
      }

      {result && (
        <div className="space-y-4">
          <div className="card p-5">
            <h3 className="font-display font-semibold">
              نتيجة الاستيراد — {result.quizTitle}
            </h3>
            <p className="mt-1 text-sm text-ink/70">
              أُنشئ {result.created.length} · أُعيد استخدام {result.reused.length}{" "}
              {result.linked && result.linked.length > 0 && <> · طلبات إضافة {result.linked.length}</>}
              {" "}· أخطاء {result.errors.length}
            </p>
          </div>

          {result.created.length > 0 && (
            <div className="card p-5">
              <div className="mb-3 flex items-center justify-between">
                <h4 className="font-medium">حسابات أُنشئت (بيانات الدخول)</h4>
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    onClick={() => printCards(result.created)}
                    className="btn-primary px-3 py-1.5 text-sm"
                  >
                    طباعة بطاقات الدخول
                  </button>
                  <button
                    onClick={() => exportCredentials(result.created)}
                    className="text-sm text-primary hover:underline"
                  >
                    تنزيل بيانات الدخول (Excel)
                  </button>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-ink/50">
                    <tr>
                      <th className="p-2 text-right">الاسم</th>
                      <th className="p-2 text-right">رمز الطالب</th>
                      <th className="p-2 text-right">كلمة السرّ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.created.map((c, i) => (
                      <tr key={i} className="border-t border-line">
                        <td className="p-2">{c.name}</td>
                        <td className="p-2" dir="ltr">{c.studentCode}</td>
                        <td className="p-2" dir="ltr">{c.password}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {result.linked && result.linked.length > 0 && (
            <div className="card p-5">
              <h4 className="mb-2 font-medium">طلبات إضافة طلاب موجودين (بحسب الرمز)</h4>
              <ul className="space-y-1 text-sm text-ink/70">
                {result.linked.map((l) => (
                  <li key={l.row}>
                    صفّ {l.row} — <bdi dir="ltr">{l.code}</bdi>: {LINK_STATUS_LABEL[l.status] ?? l.status}
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-xs text-ink/50">
                لا نكشف هل الرمز لطالب موجود أم لا؛ يظهر الطالب في قائمتك متى وافق (طلباتك المعلّقة في «طلابي»).
              </p>
            </div>
          )}

          {result.errors.length > 0 && (
            <div className="card p-5">
              <h4 className="mb-2 font-medium text-red-600">
                صفوف بها أخطاء
              </h4>
              <ul className="space-y-1 text-sm text-ink/70">
                {result.errors.map((e, i) => (
                  <li key={i}>
                    صفّ {e.row}: {e.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

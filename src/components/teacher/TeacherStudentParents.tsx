"use client";
// src/components/teacher/TeacherStudentParents.tsx
// أولياء أمر الطالب (من إنشاء هذا المدرّس): إنشاء وليّ وطباعة بطاقة دخوله، ربط وليّ سابق، فكّ الربط، إعادة بطاقة.
// في صفحة مستقلّة `/teacher/students/[id]/parents` للمدرّس المُنشئ بإذن إدارة الطلاب. المدرّس لا يرى أولياء أنشأهم غيره.
import { useState } from "react";
import { useRouter } from "next/navigation";
import ConfirmButton from "@/components/ConfirmButton";
import { buildCredentialCardsHtml } from "@/lib/credentialCards";
import { printHtmlInHiddenFrame } from "@/lib/printHtml";

export interface LinkedParent {
  id: string;
  name: string;
  /** معرّف الدخول: البريد أو الاسم الكامل. */
  identifier: string;
}

export default function TeacherStudentParents({
  studentId,
  studentName,
  linked,
  available,
  maxParents,
  brandName,
  teacherName,
}: {
  studentId: string;
  studentName: string;
  linked: LinkedParent[];
  /** أولياء أنشأهم المدرّس ولم يُربَطوا بهذا الطالب بعد. */
  available: { id: string; name: string }[];
  maxParents: number;
  brandName: string;
  teacherName: string;
}) {
  const router = useRouter();
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [gender, setGender] = useState<"MALE" | "FEMALE">("MALE");
  const [email, setEmail] = useState("");
  const [pick, setPick] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");

  function printCard(card: { name: string; identifier: string; password: string }, childNames: string[]) {
    printHtmlInHiddenFrame(
      buildCredentialCardsHtml(
        [
          {
            name: card.name,
            studentCode: card.identifier,
            password: card.password,
            group: childNames.length ? `وليّ أمر ${childNames.join("، ")}` : undefined,
          },
        ],
        {
          brandName,
          teacherName,
          role: "PARENT",
          loginUrl: `${window.location.origin}/login?role=PARENT`,
        }
      )
    );
  }

  async function call(url: string, method: string, body?: unknown) {
    setBusy(true);
    setError("");
    setNote("");
    const res = await fetch(url, {
      method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setError(data.error ?? "تعذّر التنفيذ.");
      return null;
    }
    return data;
  }

  async function create() {
    const data = await call(`/api/teacher/students/${studentId}/parents`, "POST", {
      firstName,
      lastName,
      gender,
      email,
    });
    if (!data) return;
    setFirstName("");
    setLastName("");
    setEmail("");
    setNote("أُنشئ حساب الوليّ وربطه بالطالب، وفُتحت نافذة طباعة بطاقة دخوله (كلمة السرّ لا تُعرَض بعد إغلاقها).");
    printCard(data.card, [data.childName]);
    router.refresh();
  }

  async function linkExisting() {
    if (!pick) return;
    const data = await call(`/api/teacher/students/${studentId}/parents`, "POST", { parentId: pick });
    if (!data) return;
    setPick("");
    router.refresh();
  }

  async function unlink(parentId: string) {
    const data = await call(`/api/teacher/students/${studentId}/parents`, "DELETE", { parentId });
    if (data) router.refresh();
  }

  async function resetCard(parentId: string) {
    const data = await call(`/api/teacher/parents/${parentId}/reset-card`, "POST");
    if (!data) return;
    setNote("أُعيدت كلمة السرّ وفُتحت نافذة الطباعة.");
    printCard(data.card, data.childNames ?? []);
  }

  const full = linked.length >= maxParents;

  return (
    <div className="card max-w-2xl space-y-4 p-5">
      <div>
        <h3 className="font-display font-semibold">أولياء الأمر</h3>
        <p className="mt-1 text-sm text-ink/60">
          أنشئ حساباً لوليّ أمر «{studentName}» ليتابع نتائجه (قراءة فقط) ويراسلك. تظهر هنا الحسابات التي أنشأتَها أنت
          فقط.
        </p>
      </div>

      {linked.length === 0 ? (
        <p className="rounded-xl bg-ink/5 p-3 text-sm text-ink/60">لا أولياء من إنشائك مرتبطون بهذا الطالب.</p>
      ) : (
        <ul className="space-y-2">
          {linked.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line p-3">
              <div>
                <span className="font-medium">{p.name}</span>
                <p className="mt-0.5 text-xs text-ink/50">
                  الدخول: <bdi dir="ltr">{p.identifier}</bdi>
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <ConfirmButton
                  onConfirm={() => resetCard(p.id)}
                  label="بطاقة دخول جديدة"
                  confirmLabel="نعم، أعِد الكلمة"
                  message={`ستُعاد كلمة سرّ «${p.name}» إلى كلمة جديدة فتبطل كلمته الحالية، وتُطبع بطاقة دخوله. متابعة؟`}
                  danger={false}
                  disabled={busy}
                  className="text-sm text-primary hover:underline"
                />
                <ConfirmButton
                  onConfirm={() => unlink(p.id)}
                  label="فكّ الربط"
                  confirmLabel="فكّ الربط"
                  message={`فكّ ربط «${p.name}» عن هذا الطالب؟ (يبقى حساب الوليّ)`}
                  disabled={busy}
                  className="text-sm text-red-700 hover:underline"
                />
              </div>
            </li>
          ))}
        </ul>
      )}

      {full ? (
        <p className="text-sm text-ink/60">بلغ الطالب الحدّ الأقصى من الأولياء المرتبطين.</p>
      ) : (
        <>
          {available.length > 0 && (
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-[12rem] flex-1">
                <label htmlFor="pickParent" className="mb-1 block text-sm font-medium">
                  ربط وليّ أنشأتَه سابقاً (مثلاً لأخٍ آخر)
                </label>
                <select id="pickParent" className="field" value={pick} onChange={(e) => setPick(e.target.value)}>
                  <option value="">— اختر —</option>
                  {available.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </div>
              <button type="button" onClick={linkExisting} disabled={busy || !pick} className="btn-primary px-4 py-2 text-sm">
                ربط
              </button>
            </div>
          )}

          <div className="space-y-2 rounded-xl bg-ink/5 p-3">
            <p className="text-sm font-medium">إنشاء وليّ أمر جديد وربطه</p>
            <div className="grid gap-2 sm:grid-cols-2">
              <div>
                <label htmlFor="parentFirst" className="mb-1 block text-xs text-ink/60">الاسم الأول *</label>
                <input id="parentFirst" className="field" value={firstName} onChange={(e) => setFirstName(e.target.value)} />
              </div>
              <div>
                <label htmlFor="parentLast" className="mb-1 block text-xs text-ink/60">الاسم الأخير *</label>
                <input id="parentLast" className="field" value={lastName} onChange={(e) => setLastName(e.target.value)} />
              </div>
              <div>
                <label htmlFor="parentGender" className="mb-1 block text-xs text-ink/60">الجنس *</label>
                <select id="parentGender" className="field" value={gender} onChange={(e) => setGender(e.target.value as "MALE" | "FEMALE")}>
                  <option value="MALE">ذكر (أب / وليّ)</option>
                  <option value="FEMALE">أنثى (أمّ / وليّة)</option>
                </select>
              </div>
              <div>
                <label htmlFor="parentEmail" className="mb-1 block text-xs text-ink/60">البريد (اختياري)</label>
                <input id="parentEmail" dir="ltr" type="email" className="field" value={email} onChange={(e) => setEmail(e.target.value)} />
              </div>
            </div>
            <p className="text-xs text-ink/50">
              بلا بريد يدخل الوليّ باسمه الكامل. كلمة السرّ تُولَّد تلقائياً وتظهر على البطاقة المطبوعة فقط، ويُطلب من الوليّ
              تغييرها عند أول دخول.
            </p>
            <button
              type="button"
              onClick={create}
              disabled={busy || !firstName.trim() || !lastName.trim()}
              className="btn-primary px-4 py-2 text-sm"
            >
              {busy ? "جارٍ التنفيذ…" : "إنشاء وربط وطباعة البطاقة"}
            </button>
          </div>
        </>
      )}

      {note && <p className="text-sm text-primary-dark">{note}</p>}
      {error && <p className="text-sm text-red-600">{error}</p>}
    </div>
  );
}

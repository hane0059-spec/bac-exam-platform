"use client";
// src/components/student/ConfirmDialog.tsx
// نافذة تأكيد للطالب (الزرّ المُركَّز افتراضياً هو التراجع، وEsc/النقر خارجها يُغلقها).
import { useEffect } from "react";

// نافذة تأكيد قبل إجراء لا رجعة فيه (إنهاء الاختبار/التسليم النهائي). الافتراضي المُركَّز هو العودة.
export default function ConfirmDialog({
  title,
  body,
  confirmLabel,
  cancelLabel,
  busy = false,
  busyLabel = "جارٍ التسليم…",
  onConfirm,
  onCancel,
}: {
  title: string;
  body: string;
  confirmLabel: string;
  cancelLabel: string;
  busy?: boolean;
  busyLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onCancel]);
  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-ink/50 p-4"
      onClick={() => !busy && onCancel()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="w-full max-w-sm rounded-2xl bg-surface p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 className="font-display text-lg font-bold">{title}</h3>
        <p className="mt-1.5 text-sm leading-relaxed text-ink/70">{body}</p>
        <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            className="rounded-xl border border-red-300 px-4 py-2.5 text-sm font-medium text-red-800 transition hover:bg-red-50 disabled:opacity-60"
          >
            {busy ? busyLabel : confirmLabel}
          </button>
          <button
            type="button"
            autoFocus
            onClick={onCancel}
            disabled={busy}
            className="rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-primary-dark"
          >
            {cancelLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

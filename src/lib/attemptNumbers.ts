// src/lib/attemptNumbers.ts
// ترقيم محاولات الطالب بعد حذف بعضها (دالة نقيّة).

export interface NumberedSession {
  id: string;
  startedAt: Date;
  attemptNumber: number;
}

/**
 * بعد حذف محاولات، تُرقَّم المتبقّية 1..n بترتيب البدء. بدونه تتكرّر الأرقام: يحذف المدرّس المحاولة 1 فتبقى 2 وتبدأ
 * الجديدة برقم (عدد المنتهية + 1) = 2 أيضاً (الرقم يدخل في بذرة خلط الأسئلة وفي جدول النتائج).
 * يُعيد التحديثات اللازمة فقط.
 */
export function renumberPlan(all: readonly NumberedSession[], deleteIds: readonly string[]): { id: string; attemptNumber: number }[] {
  const gone = new Set(deleteIds);
  return all
    .filter((s) => !gone.has(s.id))
    .sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime())
    .flatMap((s, i) => (s.attemptNumber === i + 1 ? [] : [{ id: s.id, attemptNumber: i + 1 }]));
}

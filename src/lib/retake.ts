// src/lib/retake.ts
// تنبيه «محاولة إضافية» قبل أن يبدأ الطالب اختباراً سبق أن قدّمه (صياغة محايدة الجنس).

export interface RetakeInfo {
  /** رقم المحاولة القادمة. */
  attempt: number;
  maxAttempts: number;
}

export function retakeMessage({ attempt, maxAttempts }: RetakeInfo, timed: boolean): string {
  return (
    `سبق تقديم هذا الاختبار. هذه محاولة إضافية (رقم ${attempt} من ${maxAttempts})` +
    (attempt >= maxAttempts ? " وهي الأخيرة" : "") +
    "، ونتيجتك السابقة تبقى محفوظة." +
    (timed ? " يعمل المؤقّت فور البدء ولا يتوقّف." : "") +
    " المتابعة؟"
  );
}

// src/lib/keyImpactMessage.ts
// نصّ تأكيد تغيير مفتاح الإجابة (آمن للعميل).
import type { KeyImpact } from "@/lib/answerKeyApply";

export function keyImpactMessage(i: KeyImpact): string {
  const lines = ["تغيير الإجابة الصحيحة يعيد تصحيح إجابات الطلاب الذين أجابوا عن هذا السؤال:"];
  lines.push(`• إجابات ستتغيّر: ${i.answers}`);
  if (i.students > 0) {
    lines.push(`• طلاب تتغيّر درجتهم: ${i.students} (ترتفع لـ${i.up}، وتنخفض لـ${i.down}) ويصلهم إشعار`);
  } else {
    lines.push("• لا تتغيّر درجة اختبار منتهٍ لأيّ طالب");
  }
  if (i.manualKept > 0) lines.push(`• إجابات صحّحتَها بيدك تبقى كما هي: ${i.manualKept}`);
  lines.push("", "متابعة؟");
  return lines.join("\n");
}

// src/lib/sessionDeletion.ts
// حذف نتيجة طالب (محاولة بعينها أو كلّها) ليُعيد الاختبار: إعادة ترقيم المحاولات المتبقّية، وإعادة حساب تحليلات
// التقدّم، وإشعار الطالب. الحراسة (ملكية الاختبار/لا جلسة جارية/لا اعتراض مفتوح) على المستدعي.
import { prisma } from "@/lib/prisma";
import { createNotification } from "@/lib/notifications";
import { updateStudentConceptPerformance } from "@/lib/studentProgress";
import { renumberPlan } from "@/lib/attemptNumbers";

/** يحذف جلسات طالب على اختبار (إجاباتها أولاً: لا cascade من جهتها) ويعيد ترقيم ما بقي، في معاملة واحدة. */
export async function removeSessions(quizId: string, studentId: string, sessionIds: string[]): Promise<void> {
  if (sessionIds.length === 0) return;
  const all = await prisma.examSession.findMany({
    where: { quizId, studentId },
    select: { id: true, startedAt: true, attemptNumber: true },
  });
  const plan = renumberPlan(all, sessionIds);
  await prisma.$transaction([
    prisma.studentAnswer.deleteMany({ where: { sessionId: { in: sessionIds } } }),
    // المرفقات والاعتراضات والرسائل المرتبطة بالجلسة تُحذف cascade.
    prisma.examSession.deleteMany({ where: { id: { in: sessionIds }, quizId, studentId } }),
    ...plan.map((p) => prisma.examSession.update({ where: { id: p.id }, data: { attemptNumber: p.attemptNumber } })),
  ]);
}

/** بعد الحذف: تحليلات تقدّم الطالب تُشتقّ من إجاباته الباقية (best-effort)، ثم يُشعَر. لا يرمي أبداً. */
export async function afterResultsRemoved(opts: {
  studentId: string;
  quizId: string;
  quizTitle: string;
  all: boolean;
}): Promise<void> {
  try {
    await updateStudentConceptPerformance(opts.studentId);
  } catch {
    // تحليلات فقط: فشلها لا يُبطل الحذف.
  }
  await createNotification({
    userId: opts.studentId,
    type: "RESULT_RESET",
    message: `أتاح لك مدرّسك إعادة اختبار «${opts.quizTitle}»: ${
      opts.all ? "حُذفت نتائجك السابقة" : "حُذفت إحدى نتائجك"
    } ويمكنك المحاولة من جديد.`,
    linkUrl: `/student/quizzes/${opts.quizId}`,
  }).catch(() => {});
}

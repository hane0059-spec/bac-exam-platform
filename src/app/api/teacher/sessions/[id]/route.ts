// src/app/api/teacher/sessions/[id]/route.ts
// DELETE: المدرّس يحذف **نتيجة محاولة واحدة** لطالب على اختباره (انقطع إنترنته أو سلّم بالغلط) ليُعيد المحاولة.
// الحراسة: مدرّس فعّال مالك الاختبار، والجلسة منتهية، ولا جلسة جارية للطالب على الاختبار، ولا اعتراض مفتوح عليها.
// (حذف كل محاولات الطالب: «تصفير» في صفحة الإسناد.)
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getTeacherSession } from "@/lib/teacher";
import { afterResultsRemoved, removeSessions } from "@/lib/sessionDeletion";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function DELETE(_req: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const session = await getTeacherSession();
  if (!session) {
    return NextResponse.json({ error: "غير مخوّل" }, { status: 401 });
  }

  const exam = await prisma.examSession.findUnique({
    where: { id: params.id },
    select: {
      id: true,
      status: true,
      studentId: true,
      quizId: true,
      quiz: { select: { creatorId: true, title: true, availableUntil: true } },
    },
  });
  if (!exam || exam.quiz.creatorId !== session.sub) {
    return NextResponse.json({ error: "الجلسة غير موجودة" }, { status: 404 });
  }
  if (exam.status !== "COMPLETED" && exam.status !== "TIMED_OUT") {
    return NextResponse.json(
      { error: "هذه الجلسة لم تنتهِ بعد — أنهِها أولاً من صفحة النتائج إن كانت عالقة" },
      { status: 409 }
    );
  }
  const [running, openAppeals] = await Promise.all([
    prisma.examSession.count({ where: { quizId: exam.quizId, studentId: exam.studentId, status: "IN_PROGRESS" } }),
    prisma.gradeAppeal.count({ where: { sessionId: exam.id, status: "OPEN" } }),
  ]);
  if (running > 0) {
    return NextResponse.json({ error: "الطالب يؤدّي الاختبار حالياً" }, { status: 409 });
  }
  if (openAppeals > 0) {
    return NextResponse.json(
      { error: "لا يمكن الحذف: يوجد اعتراض مفتوح على هذه النتيجة — ردّ عليه أولاً" },
      { status: 409 }
    );
  }

  await removeSessions(exam.quizId, exam.studentId, [exam.id]);
  await afterResultsRemoved({ studentId: exam.studentId, quizId: exam.quizId, quizTitle: exam.quiz.title, all: false });

  const windowClosed = exam.quiz.availableUntil != null && exam.quiz.availableUntil.getTime() < Date.now();
  return NextResponse.json({ ok: true, windowClosed });
}

// src/app/api/student/file-exams/[quizId]/start/route.ts
// POST: بدء (أو استئناف) جلسة اختبار ورقي. يتحقّق من الإسناد والنشر والنافذة والمحاولات.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { withAdvisoryLock } from "@/lib/dbLock";
import {
  getStudentSession,
  isWithinWindow,
  finalizeFileSessionIfExpired,
} from "@/lib/exam";
import { parseFileExamSettings } from "@/lib/fileExam";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request, props: { params: Promise<{ quizId: string }> }) {
  const params = await props.params;
  const session = await getStudentSession();
  if (!session)
    return NextResponse.json({ error: "غير مخوّل" }, { status: 401 });
  const studentId = session.sub;
  const { quizId } = params;

  const assignment = await prisma.quizAssignment.findFirst({
    where: { quizId, studentId, quiz: { status: "PUBLISHED" } },
    include: { quiz: true },
  });
  if (!assignment || !assignment.quiz.isFileBased) {
    return NextResponse.json({ error: "هذا الاختبار غير متاح لك" }, { status: 404 });
  }
  const quiz = assignment.quiz;

  if (!isWithinWindow(quiz.availableFrom, quiz.availableUntil)) {
    return NextResponse.json(
      { error: "هذا الاختبار خارج نافذة الإتاحة" },
      { status: 403 },
    );
  }

  // استئناف جلسة جارية إن وُجدت — ما لم تكن مهلتها قد انتهت (تُنهى عندئذ).
  const existing = await prisma.examSession.findFirst({
    where: { studentId, quizId, status: "IN_PROGRESS" },
    orderBy: { startedAt: "desc" },
    select: { id: true },
  });
  if (existing) {
    const expired = await finalizeFileSessionIfExpired(existing.id);
    if (!expired) return NextResponse.json({ sessionId: existing.id });
    // انتهى الوقت → لا استئناف؛ تتابع المنطق لمنح محاولة جديدة إن سُمح.
  }

  const settings = parseFileExamSettings(quiz.settings);
  const finishedCount = await prisma.examSession.count({
    where: { studentId, quizId, status: { in: ["COMPLETED", "TIMED_OUT"] } },
  });
  const maxAllowed = settings.maxAttempts + assignment.extraAttempts;
  if (finishedCount >= maxAllowed) {
    return NextResponse.json(
      { error: "استنفدت عدد المحاولات المسموح بها" },
      { status: 403 },
    );
  }

  // محاولة إضافية: لا تُنشأ إلا بتأكيد صريح من الطالب (?retake=1).
  if (finishedCount > 0 && new URL(req.url).searchParams.get("retake") !== "1") {
    return NextResponse.json({ needsConfirm: true, attempt: finishedCount + 1, maxAttempts: maxAllowed });
  }

  // الإنشاء تحت قفل (طالب+اختبار) كمسار الاختبار العادي: بدونه تمرّ الطلبات المتوازية كلّها من الفحصين أعلاه فتُفتح
  // عدّة جلسات لمحاولة واحدة. داخل القفل يُعاد الفحص **بعميل المعاملة فقط** (قاعدة القفل).
  const outcome = await withAdvisoryLock(`start:${studentId}:${quizId}`, async (tx) => {
    const open = await tx.examSession.findFirst({
      where: { studentId, quizId, status: "IN_PROGRESS" },
      orderBy: { startedAt: "desc" },
      select: { id: true },
    });
    if (open) return { sessionId: open.id }; // سبقه طلب متوازٍ: استئناف جلسته
    const doneNow = await tx.examSession.count({
      where: { studentId, quizId, status: { in: ["COMPLETED", "TIMED_OUT"] } },
    });
    // تغيّر العدد منذ حسابنا (انتهت جلسة بين الفحص والقفل): لا ننشئ برقم محاولة قديم.
    if (doneNow !== finishedCount) return null;
    const row = await tx.examSession.create({
      data: {
        studentId,
        quizId,
        status: "IN_PROGRESS",
        attemptNumber: finishedCount + 1,
        pathTaken: [],
      },
      select: { id: true },
    });
    return { sessionId: row.id };
  });
  if (!outcome) {
    return NextResponse.json({ error: "تعذّر بدء الاختبار الآن — أعد المحاولة." }, { status: 409 });
  }
  return NextResponse.json(outcome);
}

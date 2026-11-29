// src/app/api/student/file-exams/[quizId]/start/route.ts
// POST: بدء (أو استئناف) جلسة اختبار ورقي. يتحقّق من الإسناد والنشر والنافذة والمحاولات.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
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

  const created = await prisma.examSession.create({
    data: {
      studentId,
      quizId,
      status: "IN_PROGRESS",
      attemptNumber: finishedCount + 1,
      pathTaken: [],
    },
    select: { id: true },
  });
  return NextResponse.json({ sessionId: created.id });
}

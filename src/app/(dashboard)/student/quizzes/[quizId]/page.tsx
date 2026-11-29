// src/app/(dashboard)/student/quizzes/[quizId]/page.tsx
// صفحة أداء اختبار: تتحقّق من الإسناد ثم تُحمّل المُشغّل المناسب (شجري أو ورقي).
import Link from "next/link";
import { redirect, notFound } from "next/navigation";
import { getSession } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import DashboardShell from "@/components/DashboardShell";
import QuizRunner from "@/components/student/QuizRunner";
import FileExamRunner from "@/components/student/FileExamRunner";
import {
  parseSettings,
  isWithinWindow,
  remainingSeconds,
  finalizeFileSessionIfExpired,
} from "@/lib/exam";
import { parseFileExamSettings } from "@/lib/fileExam";

export const dynamic = "force-dynamic";

export default async function TakeQuizPage(
  props: {
    params: Promise<{ quizId: string }>;
    searchParams: Promise<{ view?: string }>;
  }
) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const session = await getSession();
  if (!session) redirect("/login");
  if (session.role !== "STUDENT") redirect("/");
  const studentId = session.sub;

  // الملكية: الاختبار مُسنَد لهذا الطالب ومنشور.
  const assignment = await prisma.quizAssignment.findFirst({
    where: {
      quizId: params.quizId,
      studentId,
      quiz: { status: "PUBLISHED" },
    },
    include: {
      quiz: {
        include: {
          nodes: { where: { nodeType: "QUESTION" }, select: { id: true } },
          subject: { select: { name: true } },
        },
      },
    },
  });
  if (!assignment) notFound();

  const quiz = assignment.quiz;

  if (!quiz.isFileBased) {
    const settings = parseSettings(quiz.settings);

    // عرض آخر نتيجة منتهية مباشرةً (بلا شاشة «ابدأ الاختبار» المخيفة) — يُطلَب
    // صراحةً بـ?view=result، لمراجعة نتيجة/ردّ رسالة دون إيحاء ببدء محاولة.
    let viewSessionId: string | undefined;
    if (searchParams.view === "result") {
      const lastFinished = await prisma.examSession.findFirst({
        where: {
          studentId,
          quizId: quiz.id,
          status: { in: ["COMPLETED", "TIMED_OUT"] },
        },
        orderBy: { completedAt: "desc" },
        select: { id: true },
      });
      viewSessionId = lastFinished?.id;
    }

    const mine = await prisma.examSession.findMany({
      where: { studentId, quizId: quiz.id },
      select: { status: true },
    });
    const attemptsUsed = mine.filter((s) => s.status === "COMPLETED" || s.status === "TIMED_OUT").length;

    return (
      <DashboardShell session={session}>
        <div className="mb-6">
          <Link href="/student/quizzes" className="-my-2 inline-block py-2 text-base font-semibold text-red-800 hover:text-red-900 hover:underline">
            ← اختباراتي
          </Link>
        </div>
        <QuizRunner
          key={viewSessionId ?? "run"}
          attemptsUsed={attemptsUsed}
          maxAttempts={settings.maxAttempts + assignment.extraAttempts}
          resumable={mine.some((s) => s.status === "IN_PROGRESS")}
          quizId={quiz.id}
          title={quiz.title}
          description={quiz.description}
          questionCount={quiz.nodes.length}
          timeLimitSec={settings.timeLimitSec}
          gender={session.gender}
          viewSessionId={viewSessionId}
          subjectName={quiz.subject.name}
        />
      </DashboardShell>
    );
  }

  // ─── اختبار ورقي/مرفوع ───
  const settings = parseFileExamSettings(quiz.settings);

  // فرض المهلة على الخادم قبل عرض الحالة (إن انتهى وقت الجلسة الجارية).
  const ip = await prisma.examSession.findFirst({
    where: { studentId, quizId: quiz.id, status: "IN_PROGRESS" },
    select: { id: true },
  });
  if (ip) await finalizeFileSessionIfExpired(ip.id);

  const [examFile, inProgress, finished, finishedCount] = await Promise.all([
    prisma.attachment.findFirst({
      where: { quizId: quiz.id, kind: "EXAM_FILE" },
      select: { id: true, mimeType: true },
    }),
    prisma.examSession.findFirst({
      where: { studentId, quizId: quiz.id, status: "IN_PROGRESS" },
      orderBy: { startedAt: "desc" },
      select: {
        id: true,
        startedAt: true,
        attachments: {
          where: { kind: "ANSWER_UPLOAD" },
          orderBy: { createdAt: "asc" },
          select: { id: true, mimeType: true },
        },
      },
    }),
    prisma.examSession.findFirst({
      where: {
        studentId,
        quizId: quiz.id,
        status: { in: ["COMPLETED", "TIMED_OUT"] },
      },
      orderBy: { completedAt: "desc" },
      select: {
        id: true,
        needsGrading: true,
        totalScore: true,
        maxPossibleScore: true,
        percentage: true,
        teacherFeedback: true,
        attachments: {
          where: { kind: "ANSWER_UPLOAD" },
          orderBy: { createdAt: "asc" },
          select: {
            id: true,
            mimeType: true,
            annotations: {
              orderBy: { createdAt: "asc" },
              select: { id: true, x: true, y: true, text: true },
            },
          },
        },
      },
    }),
    prisma.examSession.count({
      where: {
        studentId,
        quizId: quiz.id,
        status: { in: ["COMPLETED", "TIMED_OUT"] },
      },
    }),
  ]);

  // آخر اعتراض على الجلسة المنتهية (للاختبار الورقي).
  const lastAppeal = finished
    ? await prisma.gradeAppeal.findFirst({
        where: { sessionId: finished.id },
        orderBy: { createdAt: "desc" },
        select: { status: true, reason: true, teacherResponse: true },
      })
    : null;

  const lastMessages = finished
    ? await prisma.studentMessage.findMany({
        where: { sessionId: finished.id, studentId },
        orderBy: { createdAt: "desc" },
        select: { id: true, kind: true, body: true, status: true, teacherResponse: true },
      })
    : [];

  const open = isWithinWindow(quiz.availableFrom, quiz.availableUntil);
  const maxAttempts = settings.maxAttempts + assignment.extraAttempts;
  const canStart = open && !inProgress && finishedCount < maxAttempts;

  let view: "locked" | "not_started" | "in_progress" | "submitted" | "graded";
  if (inProgress) view = "in_progress";
  else if (finished)
    view = finished.needsGrading ? "submitted" : "graded";
  else view = canStart ? "not_started" : "locked";

  return (
    <DashboardShell session={session}>
      <div className="mb-6">
        <Link href="/student/quizzes" className="-my-2 inline-block py-2 text-base font-semibold text-red-800 hover:text-red-900 hover:underline">
          ← اختباراتي
        </Link>
      </div>
      <FileExamRunner
        quizId={quiz.id}
        title={quiz.title}
        description={quiz.description}
        examFileId={examFile?.id ?? null}
        view={view}
        canStart={canStart}
        timeLimitSec={settings.timeLimitSec}
        timeRemainingSec={
          inProgress
            ? remainingSeconds(inProgress.startedAt, settings.timeLimitSec)
            : null
        }
        sessionId={inProgress?.id ?? null}
        inProgressUploads={inProgress?.attachments ?? []}
        finished={
          finished
            ? {
                needsGrading: finished.needsGrading,
                score: Number(finished.totalScore),
                max: Number(finished.maxPossibleScore),
                percentage: Number(finished.percentage),
                feedback: finished.teacherFeedback,
                uploads: finished.attachments,
                sessionId: finished.id,
                appeal: lastAppeal,
                messages: lastMessages,
              }
            : null
        }
        archived={assignment.studentArchivedAt != null}
      />
    </DashboardShell>
  );
}

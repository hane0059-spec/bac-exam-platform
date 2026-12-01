// src/app/(dashboard)/teacher/sessions/[id]/page.tsx
// مراجعة المدرّس لجلسة طالب على أحد اختباراته.
import Link from "next/link";
import { redirect, notFound } from "next/navigation";
import { getSession } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { getSessionReview } from "@/lib/exam";
import { eligibleForTeacherCertificate } from "@/lib/certificate";
import DashboardShell from "@/components/DashboardShell";
import SessionReviewView from "@/components/SessionReviewView";
import GradePanel from "@/components/teacher/GradePanel";
import SessionFeedbackBox from "@/components/teacher/SessionFeedbackBox";
import DeleteResultButton from "@/components/teacher/DeleteResultButton";

export const dynamic = "force-dynamic";

export default async function TeacherSessionReviewPage(
  props: {
    params: Promise<{ id: string }>;
  }
) {
  const params = await props.params;
  const session = await getSession();
  if (!session) redirect("/login");
  if (session.role !== "TEACHER") redirect("/");

  // الملكية: الجلسة على اختبار يملكه هذا المدرّس.
  const exam = await prisma.examSession.findUnique({
    where: { id: params.id },
    select: { quizId: true, studentId: true, quiz: { select: { creatorId: true, availableUntil: true } } },
  });
  if (!exam || exam.quiz.creatorId !== session.sub) notFound();

  const review = await getSessionReview(params.id);
  if (!review) notFound();

  return (
    <DashboardShell session={session}>
      <div className="mb-6">
        <Link
          href={`/teacher/quizzes/${exam.quizId}/results`}
          className="-my-2 inline-block py-2 text-base font-semibold text-red-800 hover:text-red-900 hover:underline"
        >
          ← نتائج الاختبار
        </Link>
        <h2 className="mt-2 font-display text-xl font-bold">
          مراجعة: {review.studentName}
        </h2>
        {eligibleForTeacherCertificate({
          status: review.status,
          percentage: Number(review.percentage),
          needsGrading: false,
          pendingReview: review.items.some((it) => it.needsReview),
        }) && (
          <Link
            href={`/teacher/certificates/${params.id}`}
            className="mt-2 inline-flex items-center gap-1.5 rounded-xl bg-gold/15 px-3 py-1.5 text-sm font-medium text-gold hover:bg-gold/25"
          >
            🏅 إصدار شهادة تقدير (بلغ {Number(review.percentage)}%)
          </Link>
        )}
        {review.status !== "IN_PROGRESS" && (
          <div className="mt-2">
            <DeleteResultButton
              sessionId={params.id}
              studentName={review.studentName}
              windowClosed={exam.quiz.availableUntil != null && exam.quiz.availableUntil.getTime() < Date.now()}
              redirectTo={`/teacher/quizzes/${exam.quizId}/results`}
            />
          </div>
        )}
      </div>
      <div className="space-y-5">
        <GradePanel
          sessionId={params.id}
          items={review.items
            .filter(
              (it) =>
                it.type === "SHORT_ANSWER" ||
                it.type === "ESSAY" ||
                it.type === "FILL_BLANK" ||
                it.type === "DIAGRAM_LABEL"
            )
            .map((it) => ({
              nodeId: it.nodeId,
              index: it.index,
              content: it.content,
              type: it.type,
              points: it.points,
              scoreEarned: it.scoreEarned,
              isCorrect: it.isCorrect,
              needsReview: it.needsReview,
              textAnswer: it.textAnswer,
              acceptedAnswers: it.acceptedAnswers,
              explanation: it.explanation,
            }))}
        />
        {review.status !== "IN_PROGRESS" && (
          <SessionFeedbackBox
            sessionId={params.id}
            initial={review.teacherFeedback ?? ""}
            assignHref={`/teacher/quizzes/${exam.quizId}/assign?student=${exam.studentId}`}
          />
        )}
        <SessionReviewView review={review} />
      </div>
    </DashboardShell>
  );
}

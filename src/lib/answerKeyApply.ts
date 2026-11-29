// src/lib/answerKeyApply.ts
// تطبيق مفتاح إجابة جديد على سؤال أجاب عنه طلاب: يحسب الأثر أولاً (معاينة)، ثم يكتب المفتاح وإجابات الطلاب
// ودرجات جلساتهم في معاملة واحدة (إمّا الكلّ أو لا شيء)، ويشعر من تغيّرت درجته. الحراسة على المستدعي.
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { computeScore } from "@/lib/grading";
import { optionLabel } from "@/lib/teacher";
import { createNotifications } from "@/lib/notifications";
import { updateStudentConceptPerformance } from "@/lib/studentProgress";
import { regradeAnswer, type AnswerKey, type Regraded } from "@/lib/answerKey";

export interface KeyImpact {
  /** إجابات ستتغيّر درجتها أو حالتها. */
  answers: number;
  /** طلاب ستتغيّر درجة اختبارهم المنتهي. */
  students: number;
  up: number;
  down: number;
  /** إجابات صحّحها المدرّس بيده فتبقى كما هي. */
  manualKept: number;
}

interface SessionChange {
  id: string;
  studentId: string;
  quizId: string;
  quizTitle: string;
  totalScore: number;
  maxPossibleScore: number;
  percentage: number;
  direction: "up" | "down";
  pending: boolean;
}

export interface KeyPlan {
  impact: KeyImpact;
  answerUpdates: { id: string; data: Regraded }[];
  sessions: SessionChange[];
}

export async function planKeyChange(
  questionId: string,
  oldKey: AnswerKey,
  newKey: AnswerKey,
  questionPoints: number
): Promise<KeyPlan> {
  const answers = await prisma.studentAnswer.findMany({
    where: { questionId },
    select: {
      id: true,
      sessionId: true,
      nodeId: true,
      textAnswer: true,
      isCorrect: true,
      scoreEarned: true,
      needsReview: true,
      selectedOptions: { select: { id: true } },
      node: { select: { pointsOverride: true } },
    },
  });

  const answerUpdates: KeyPlan["answerUpdates"] = [];
  const changedSessions = new Set<string>();
  let manualKept = 0;
  for (const a of answers) {
    const r = regradeAnswer(
      oldKey,
      newKey,
      {
        selectedIds: a.selectedOptions.map((o) => o.id),
        textAnswer: a.textAnswer,
        isCorrect: a.isCorrect,
        scoreEarned: Number(a.scoreEarned),
        needsReview: a.needsReview,
      },
      Number(a.node.pointsOverride ?? questionPoints)
    );
    if (r === "manual") manualKept++;
    else if (r) {
      answerUpdates.push({ id: a.id, data: r });
      changedSessions.add(a.sessionId);
    }
  }

  // درجات الجلسات المنتهية بعد التغيير (محسوبة في الذاكرة).
  const sessions: SessionChange[] = [];
  if (changedSessions.size > 0) {
    const rows = await prisma.examSession.findMany({
      where: { id: { in: [...changedSessions] }, status: { in: ["COMPLETED", "TIMED_OUT"] } },
      select: {
        id: true,
        studentId: true,
        quizId: true,
        totalScore: true,
        quiz: { select: { title: true } },
        answers: { select: { id: true, nodeId: true, isCorrect: true, scoreEarned: true, needsReview: true } },
      },
    });
    const nodes = await prisma.quizNode.findMany({
      where: { quizId: { in: [...new Set(rows.map((s) => s.quizId))] }, nodeType: "QUESTION" },
      select: {
        id: true,
        quizId: true,
        pointsOverride: true,
        question: { select: { id: true, points: true, isCancelled: true } },
      },
    });
    const updated = new Map(answerUpdates.map((u) => [u.id, u.data]));
    for (const s of rows) {
      const byNode = new Map(
        s.answers.map((a) => {
          const u = updated.get(a.id);
          return [
            a.nodeId,
            u ?? { isCorrect: a.isCorrect, scoreEarned: Number(a.scoreEarned), needsReview: a.needsReview },
          ] as const;
        })
      );
      const score = computeScore(
        nodes
          .filter((n) => n.quizId === s.quizId)
          .map((n) => {
            const a = byNode.get(n.id);
            const own = n.question?.id === questionId ? questionPoints : Number(n.question?.points ?? 0);
            return {
              points: Number(n.pointsOverride ?? own),
              isCorrect: a?.isCorrect ?? false,
              earned: a ? Number(a.scoreEarned) : 0,
              isCancelled: n.question?.isCancelled ?? false,
            };
          })
      );
      const before = Number(s.totalScore);
      if (Math.abs(score.earned - before) < 0.005) continue;
      sessions.push({
        id: s.id,
        studentId: s.studentId,
        quizId: s.quizId,
        quizTitle: s.quiz.title,
        totalScore: score.earned,
        maxPossibleScore: score.max,
        percentage: score.percentage,
        direction: score.earned > before ? "up" : "down",
        pending: [...byNode.values()].some((a) => a.needsReview),
      });
    }
  }

  const distinct = (list: SessionChange[]) => new Set(list.map((s) => s.studentId)).size;
  return {
    impact: {
      answers: answerUpdates.length,
      students: distinct(sessions),
      up: distinct(sessions.filter((s) => s.direction === "up")),
      down: distinct(sessions.filter((s) => s.direction === "down")),
      manualKept,
    },
    answerUpdates,
    sessions,
  };
}

export async function applyKeyChange(
  questionId: string,
  newKey: AnswerKey,
  scalar: Prisma.QuestionUncheckedUpdateInput,
  plan: KeyPlan
): Promise<void> {
  const usesAccepted = newKey.type === "SHORT_ANSWER" || newKey.type === "CALCULATION";
  const pairIds =
    newKey.type === "MATCHING"
      ? await prisma.questionMatchingPair.findMany({
          where: { questionId },
          orderBy: { orderNum: "asc" },
          select: { id: true },
        })
      : [];

  await prisma.$transaction([
    prisma.question.update({
      where: { id: questionId },
      data: { ...scalar, ...(usesAccepted ? { acceptedAnswers: newKey.acceptedAnswers } : {}) },
    }),
    // تحديث الخيارات في مكانها: معرّفاتها محفوظة لأنّ إجابات الطلاب تشير إليها.
    ...newKey.options.map((o) =>
      prisma.questionOption.update({
        where: { id: o.id },
        data: {
          content: o.content,
          isCorrect: o.isCorrect,
          orderNum: o.orderNum,
          label: optionLabel(newKey.type, o.orderNum, o.content),
        },
      })
    ),
    ...pairIds.map((p, i) =>
      prisma.questionMatchingPair.update({
        where: { id: p.id },
        data: { leftItem: newKey.pairs[i].left, rightItem: newKey.pairs[i].right },
      })
    ),
    ...plan.answerUpdates.map((u) => prisma.studentAnswer.update({ where: { id: u.id }, data: u.data })),
    ...plan.sessions.map((s) =>
      prisma.examSession.update({
        where: { id: s.id },
        data: { totalScore: s.totalScore, maxPossibleScore: s.maxPossibleScore, percentage: s.percentage },
      })
    ),
  ]);

  // ما بعد الكتابة (لا يُبطلها فشله): تحليلات التقدّم وإشعار من تغيّرت درجته.
  for (const studentId of new Set(plan.sessions.map((s) => s.studentId))) {
    try {
      await updateStudentConceptPerformance(studentId);
    } catch {
      // تحليلات فقط.
    }
  }
  try {
    await createNotifications(
      plan.sessions.map((s) => ({
        userId: s.studentId,
        type: "RECOMPUTED",
        message:
          `صحّح المدرّس مفتاح إجابة سؤال في «${s.quizTitle}»` +
          (s.pending ? " وأُعيد حساب درجتك." : ` — درجتك الآن ${s.percentage}%.`),
        linkUrl: `/student/quizzes/${s.quizId}`,
      }))
    );
  } catch {
    // الإشعار لا يكسر التصحيح.
  }
}

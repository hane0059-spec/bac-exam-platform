// src/app/api/teacher/questions/[id]/route.ts
// GET: سؤال مفرد للتحرير. PATCH: تعديل. DELETE: حذف ناعم.
// قاعدة الأمان: المدرّس المُنشئ فقط؛ والسؤال المُستخدَم في إجابات لا تتغيّر بنيته (نوع/عدد الخيارات)، أمّا مفتاح
// الإجابة فيُصحَّح (?confirmKey=1 بعد معاينة الأثر) ويُعاد تصحيح الإجابات وحساب الدرجات.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import {
  getTeacherSession,
  teacherTeachesSubject,
  questionInputSchema,
  optionLabel,
} from "@/lib/teacher";
import { buildNewKey, sameKey, type AnswerKey } from "@/lib/answerKey";
import { applyKeyChange, planKeyChange } from "@/lib/answerKeyApply";
import { isMathAnswer } from "@/lib/mathAnswer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60; // إعادة تصحيح صفّ كامل

async function ownedQuestion(teacherId: string, id: string) {
  const q = await prisma.question.findUnique({ where: { id } });
  if (!q || q.creatorId !== teacherId || !q.isActive) return null;
  return q;
}

export async function GET(_req: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const session = await getTeacherSession();
  if (!session) {
    return NextResponse.json({ error: "غير مخوّل" }, { status: 401 });
  }
  const q = await prisma.question.findUnique({
    where: { id: params.id },
    include: {
      options: { orderBy: { orderNum: "asc" } },
      matchingPairs: { orderBy: { orderNum: "asc" } },
      _count: { select: { studentAnswers: true } },
    },
  });
  if (!q || q.creatorId !== session.sub || !q.isActive) {
    return NextResponse.json({ error: "السؤال غير موجود" }, { status: 404 });
  }
  return NextResponse.json({
    question: {
      id: q.id,
      type: q.type,
      subjectId: q.subjectId,
      chapterId: q.chapterId,
      conceptId: q.conceptId,
      content: q.content,
      difficulty: q.difficulty,
      points: Number(q.points),
      explanation: q.explanation ?? "",
      tags: q.tags,
      acceptedAnswers: q.acceptedAnswers,
      options: q.options.map((o) => ({
        id: o.id,
        content: o.content,
        isCorrect: o.isCorrect,
      })),
      matchingPairs: q.matchingPairs.map((p) => ({
        left: p.leftItem,
        right: p.rightItem,
      })),
      used: q._count.studentAnswers > 0,
    },
  });
}

export async function PATCH(req: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const session = await getTeacherSession();
  if (!session) {
    return NextResponse.json({ error: "غير مخوّل" }, { status: 401 });
  }
  const existing = await ownedQuestion(session.sub, params.id);
  if (!existing) {
    return NextResponse.json({ error: "السؤال غير موجود" }, { status: 404 });
  }

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ error: "طلب غير صالح" }, { status: 400 });
  }
  const parsed = questionInputSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "بيانات غير صالحة" },
      { status: 400 }
    );
  }
  const data = parsed.data;

  if (!(await teacherTeachesSubject(session.sub, data.subjectId))) {
    return NextResponse.json(
      { error: "لا تملك صلاحية على هذه المادة" },
      { status: 403 }
    );
  }

  const used =
    (await prisma.studentAnswer.count({
      where: { questionId: existing.id },
    })) > 0;

  // السؤال المُستخدَم: يُمنع تغيير النوع أو بنية الخيارات (حفاظاً على الإجابات).
  if (used && data.type !== existing.type) {
    return NextResponse.json(
      { error: "السؤال مُستخدَم في إجابات الطلاب — لا يمكن تغيير نوعه" },
      { status: 409 }
    );
  }

  const usesAccepted =
    data.type === "SHORT_ANSWER" || data.type === "CALCULATION";
  const isMatching = data.type === "MATCHING";

  const scalar = {
    subjectId: data.subjectId,
    chapterId: data.chapterId ?? null,
    conceptId: data.conceptId ?? null,
    content: data.content,
    difficulty: data.difficulty,
    points: data.points,
    explanation: data.explanation || null,
    tags: data.tags,
  };

  if (used) {
    // البنية ثابتة (لا إضافة/حذف خيارات)، والمفتاح قابل للتصحيح مع إعادة تصحيح إجابات الطلاب.
    const [options, pairs] = await Promise.all([
      prisma.questionOption.findMany({ where: { questionId: existing.id }, orderBy: { orderNum: "asc" } }),
      prisma.questionMatchingPair.findMany({ where: { questionId: existing.id }, orderBy: { orderNum: "asc" } }),
    ]);
    const oldKey: AnswerKey = {
      type: existing.type,
      options: options.map((o) => ({
        id: o.id,
        content: o.content,
        isCorrect: o.isCorrect,
        orderNum: o.orderNum,
      })),
      acceptedAnswers: existing.acceptedAnswers,
      pairs: pairs.map((p) => ({ left: p.leftItem, right: p.rightItem })),
      mathAnswer: isMathAnswer(existing.tags),
    };
    const next = buildNewKey(oldKey, {
      options: data.options,
      acceptedAnswers: data.acceptedAnswers,
      matchingPairs: data.matchingPairs,
      mathAnswer: isMathAnswer(data.tags),
    });
    if ("error" in next) {
      return NextResponse.json({ error: next.error }, { status: 409 });
    }
    // المقارنة للأنواع ذات المفتاح فقط (المقالي بلا مفتاح).
    if (sameKey(oldKey, next.key)) {
      await prisma.question.update({ where: { id: existing.id }, data: scalar });
      return NextResponse.json({ id: existing.id });
    }
    const plan = await planKeyChange(existing.id, oldKey, next.key, data.points);
    // تغيير يمسّ إجابات الطلاب: لا يُنفَّذ إلا بتأكيد المدرّس بعد رؤية أثره.
    if (plan.impact.answers > 0 && new URL(req.url).searchParams.get("confirmKey") !== "1") {
      return NextResponse.json({ needsConfirm: true, impact: plan.impact });
    }
    await applyKeyChange(existing.id, next.key, scalar, plan);
    return NextResponse.json({ id: existing.id, regraded: plan.impact });
  }

  // غير مُستخدَم: استبدال كامل للخيارات/الإجابات/الأزواج ضمن معاملة.
  await prisma.$transaction([
    prisma.questionOption.deleteMany({ where: { questionId: existing.id } }),
    prisma.questionMatchingPair.deleteMany({ where: { questionId: existing.id } }),
    prisma.question.update({
      where: { id: existing.id },
      data: {
        ...scalar,
        type: data.type,
        acceptedAnswers: usesAccepted ? data.acceptedAnswers : [],
        options:
          usesAccepted || isMatching
            ? undefined
            : {
                create: data.options.map((o, i) => ({
                  label: optionLabel(data.type, i, o.content),
                  content: o.content,
                  isCorrect: o.isCorrect,
                  orderNum: i,
                })),
              },
        matchingPairs: isMatching
          ? {
              create: data.matchingPairs.map((p, i) => ({
                leftItem: p.left,
                rightItem: p.right,
                orderNum: i,
              })),
            }
          : undefined,
      },
    }),
  ]);

  return NextResponse.json({ id: existing.id });
}

export async function DELETE(_req: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const session = await getTeacherSession();
  if (!session) {
    return NextResponse.json({ error: "غير مخوّل" }, { status: 401 });
  }
  const existing = await ownedQuestion(session.sub, params.id);
  if (!existing) {
    return NextResponse.json({ error: "السؤال غير موجود" }, { status: 404 });
  }
  // حذف ناعم: يبقى السجلّ حفاظاً على أي جلسات/اختبارات مرتبطة.
  await prisma.question.update({
    where: { id: existing.id },
    data: { isActive: false },
  });
  return NextResponse.json({ ok: true });
}

// src/app/api/teacher/students/[id]/parents/route.ts
// POST: إنشاء وليّ أمر وربطه بهذا الطالب `{firstName,lastName,gender,email?}`، أو ربط وليّ أنشأه المدرّس سابقاً `{parentId}`.
// DELETE: فكّ ربط وليّ (أنشأه المدرّس) عن الطالب. بإذن إدارة الطلاب، وللطلاب الذين أنشأهم المدرّس فقط.
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getTeacherSession, teacherCanManageStudents } from "@/lib/teacher";
import { ownedStudent } from "@/lib/teacherStudents";
import { hashPasswordFor } from "@/lib/passwords";
import { randomPassword } from "@/lib/externalImport";
import { checkRateLimit } from "@/lib/rateLimit";
import { MAX_PARENTS_PER_STUDENT, nameLoginConflict, ownedParent, parentLoginId } from "@/lib/teacherParents";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const optionalEmail = z.preprocess(
  (v) => (v == null || (typeof v === "string" && v.trim() === "") ? undefined : v),
  z.string().trim().email("بريد إلكتروني غير صالح (اتركه فارغاً إن لم يكن لديه بريد)").optional()
);
const createSchema = z.object({
  firstName: z.string().trim().min(1, "الاسم الأول مطلوب").max(60),
  lastName: z.string().trim().min(1, "الاسم الأخير مطلوب").max(60),
  gender: z.enum(["MALE", "FEMALE"]),
  email: optionalEmail,
});
const linkSchema = z.object({ parentId: z.string().min(1) });

async function guard(studentId: string) {
  const session = await getTeacherSession();
  if (!session) return { error: NextResponse.json({ error: "غير مخوّل" }, { status: 401 }) };
  if (!(await teacherCanManageStudents(session.sub))) {
    return {
      error: NextResponse.json(
        { error: "إدارة الطلاب غير مفعّلة لحسابك — اطلبها من إدارة المؤسّسة." },
        { status: 403 }
      ),
    };
  }
  const student = await ownedStudent(session.sub, studentId);
  if (!student) return { error: NextResponse.json({ error: "الطالب غير موجود" }, { status: 404 }) };
  return { session, student };
}

export async function POST(req: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const g = await guard(params.id);
  if (!g.session) return g.error;
  const { session, student } = g;

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ error: "طلب غير صالح" }, { status: 400 });
  }

  const existingLinks = await prisma.parentLink.count({ where: { studentId: student.id } });
  if (existingLinks >= MAX_PARENTS_PER_STUDENT) {
    return NextResponse.json(
      { error: `لهذا الطالب ${MAX_PARENTS_PER_STUDENT} أولياء مرتبطون بالفعل (الحدّ الأقصى).` },
      { status: 409 }
    );
  }

  // ربط وليّ أنشأه المدرّس سابقاً (مثلاً أخ آخر لابن سبق ربطه).
  if (raw && typeof raw === "object" && "parentId" in raw) {
    const parsed = linkSchema.safeParse(raw);
    if (!parsed.success) return NextResponse.json({ error: "بيانات غير صالحة" }, { status: 400 });
    const parent = await ownedParent(session.sub, parsed.data.parentId);
    if (!parent) return NextResponse.json({ error: "ولي الأمر غير موجود" }, { status: 404 });
    await prisma.parentLink.createMany({
      data: [{ parentId: parent.id, studentId: student.id }],
      skipDuplicates: true,
    });
    return NextResponse.json({ ok: true, id: parent.id });
  }

  // إنشاء وليّ جديد وربطه.
  const parsed = createSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "بيانات غير صالحة" }, { status: 400 });
  }
  const d = parsed.data;
  const email = d.email ? d.email.toLowerCase() : null;
  if (!checkRateLimit(`parentcreate:${session.sub}`, 20, 60 * 60 * 1000)) {
    return NextResponse.json({ error: "طلبات كثيرة، حاول بعد قليل." }, { status: 429 });
  }
  if (email && (await prisma.user.findUnique({ where: { email }, select: { id: true } }))) {
    return NextResponse.json({ error: "البريد الإلكتروني مستخدَم سابقاً" }, { status: 409 });
  }
  if (await nameLoginConflict(d.firstName, d.lastName, !!email)) {
    return NextResponse.json(
      {
        error: email
          ? "يوجد وليّ أمر بالاسم نفسه يدخل باسمه (بلا بريد)، وإنشاء هذا الحساب يُفسد دخوله. غيّر الاسم قليلاً (مثل «أبو أحمد»)."
          : "يوجد حساب بالاسم نفسه فيلتبس الدخول بالاسم. أدخل بريداً للوليّ، أو غيّر الاسم قليلاً (مثل «أبو أحمد»).",
      },
      { status: 409 }
    );
  }

  const password = randomPassword(8);
  const passwordHash = await hashPasswordFor("PARENT", password);
  const created = await prisma.user.create({
    data: {
      email,
      passwordHash,
      mustChangePassword: true,
      role: "PARENT",
      gender: d.gender,
      firstName: d.firstName,
      lastName: d.lastName,
      schoolId: student.schoolId,
      createdById: session.sub,
      parentLinks: { create: [{ studentId: student.id }] },
    },
    select: { id: true, firstName: true, lastName: true, email: true },
  });

  return NextResponse.json(
    {
      id: created.id,
      card: {
        name: `${created.firstName} ${created.lastName}`,
        identifier: parentLoginId(created),
        password,
      },
      childName: `${student.firstName} ${student.lastName}`,
    },
    { status: 201 }
  );
}

const deleteSchema = z.object({ parentId: z.string().min(1) });

export async function DELETE(req: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const g = await guard(params.id);
  if (!g.session) return g.error;
  const { session, student } = g;

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ error: "طلب غير صالح" }, { status: 400 });
  }
  const parsed = deleteSchema.safeParse(raw);
  if (!parsed.success) return NextResponse.json({ error: "بيانات غير صالحة" }, { status: 400 });
  const parent = await ownedParent(session.sub, parsed.data.parentId);
  if (!parent) return NextResponse.json({ error: "ولي الأمر غير موجود" }, { status: 404 });

  await prisma.parentLink.deleteMany({ where: { parentId: parent.id, studentId: student.id } });
  return NextResponse.json({ ok: true });
}

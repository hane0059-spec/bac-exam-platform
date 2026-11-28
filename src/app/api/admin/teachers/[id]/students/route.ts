// src/app/api/admin/teachers/[id]/students/route.ts
// POST: المدير يضيف طالباً موجوداً (برمزه) إلى مدرّس من صفحة حساب المدرّس، بلا انتظار موافقة الطالب.
// المدير العام: أيّ طالب وأيّ مدرّس. مدير المدرسة: كلاهما من مؤسّسته.
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getAdminContext } from "@/lib/admin";
import { teacherTeachesSubject } from "@/lib/teacher";
import { enrollWithinLimit } from "@/lib/teacherStudents";
import { canonicalStudentCode } from "@/lib/linkRequestShared";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  code: z.string().trim().min(1, "أدخل رمز الطالب").max(30),
  subjectId: z.string().min(1, "المادة مطلوبة"),
  groupName: z.string().trim().max(60, "اسم المجموعة طويل").optional(),
});

export async function POST(req: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const ctx = await getAdminContext();
  if (!ctx) {
    return NextResponse.json({ error: "غير مخوّل" }, { status: 401 });
  }
  const teacher = await prisma.user.findUnique({
    where: { id: params.id },
    select: { role: true, isActive: true, schoolId: true },
  });
  if (!teacher || teacher.role !== "TEACHER" || (ctx.isSchoolManager && teacher.schoolId !== ctx.schoolId)) {
    return NextResponse.json({ error: "المدرّس غير موجود" }, { status: 404 });
  }
  if (!teacher.isActive) {
    return NextResponse.json({ error: "حساب المدرّس معطَّل." }, { status: 409 });
  }

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ error: "طلب غير صالح" }, { status: 400 });
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "بيانات غير صالحة" },
      { status: 400 }
    );
  }
  const code = canonicalStudentCode(parsed.data.code);
  if (!code) {
    return NextResponse.json({ error: "رمز الطالب غير صالح (مثال: S-1002 أو 1002)" }, { status: 400 });
  }
  const { subjectId, groupName } = parsed.data;
  if (!(await teacherTeachesSubject(params.id, subjectId))) {
    return NextResponse.json({ error: "المدرّس لا يدرّس هذه المادة" }, { status: 400 });
  }

  const profile = await prisma.studentProfile.findUnique({
    where: { studentCode: code },
    select: {
      user: { select: { id: true, role: true, schoolId: true, isActive: true, firstName: true, lastName: true } },
    },
  });
  const student = profile?.user;
  // مدير المدرسة لا يرى طلاب غير مؤسّسته: الردّ نفسه كأنّ الرمز غير موجود.
  if (!student || student.role !== "STUDENT" || (ctx.isSchoolManager && student.schoolId !== ctx.schoolId)) {
    return NextResponse.json({ error: `لا يوجد طالب بالرمز ${code}` }, { status: 404 });
  }
  if (!student.isActive) {
    return NextResponse.json({ error: "حساب الطالب معطَّل." }, { status: 409 });
  }

  if (!(await enrollWithinLimit(student.id, params.id, subjectId, groupName || null))) {
    return NextResponse.json(
      { error: "بلغ المدرّس حدّ طلابه — ارفع الحدّ من هذه الصفحة أولاً." },
      { status: 409 }
    );
  }
  return NextResponse.json({ studentId: student.id, name: `${student.firstName} ${student.lastName}`, code });
}

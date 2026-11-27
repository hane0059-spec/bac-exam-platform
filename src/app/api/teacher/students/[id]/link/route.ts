// src/app/api/teacher/students/[id]/link/route.ts
// DELETE: «إزالة من قائمتي» لطالب لم يُنشئه المدرّس (أُضيف برمزه أو سجّله المدير): بلا حذف حساب ولا نتائج.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getTeacherSession, teacherCanManageStudents } from "@/lib/teacher";
import { detachStudent, teacherStudentWhere } from "@/lib/teacherStudents";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function DELETE(_req: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const session = await getTeacherSession();
  if (!session) {
    return NextResponse.json({ error: "غير مخوّل" }, { status: 401 });
  }
  if (!(await teacherCanManageStudents(session.sub))) {
    return NextResponse.json(
      { error: "إدارة الطلاب غير مفعّلة لحسابك — اطلبها من إدارة المؤسّسة." },
      { status: 403 }
    );
  }
  const student = await prisma.user.findFirst({
    where: { id: params.id, role: "STUDENT", OR: teacherStudentWhere(session.sub) },
    select: { createdById: true },
  });
  // المُنشئ يستعمل «حذف الطالب» (يحذف المنفرد ويفصل المشترك).
  if (!student || student.createdById === session.sub) {
    return NextResponse.json({ error: "الطالب غير موجود" }, { status: 404 });
  }
  await detachStudent(session.sub, params.id);
  return NextResponse.json({ ok: true });
}

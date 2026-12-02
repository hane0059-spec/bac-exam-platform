// src/app/api/teacher/parents/[id]/reset-card/route.ts
// POST: كلمة سرّ مؤقّتة جديدة لوليّ أمر أنشأه المدرّس وإعادة بيانات بطاقته للطباعة (إذن إدارة الطلاب + المُنشئ فقط).
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getTeacherSession, teacherCanManageStudents } from "@/lib/teacher";
import { hashPasswordFor } from "@/lib/passwords";
import { randomPassword } from "@/lib/externalImport";
import { createNotification } from "@/lib/notifications";
import { ownedParent, parentLoginId } from "@/lib/teacherParents";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(_req: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const session = await getTeacherSession();
  if (!session) return NextResponse.json({ error: "غير مخوّل" }, { status: 401 });
  if (!(await teacherCanManageStudents(session.sub))) {
    return NextResponse.json(
      { error: "إدارة الطلاب غير مفعّلة لحسابك — اطلبها من إدارة المؤسّسة." },
      { status: 403 }
    );
  }
  const parent = await ownedParent(session.sub, params.id);
  if (!parent) return NextResponse.json({ error: "ولي الأمر غير موجود" }, { status: 404 });

  const children = await prisma.parentLink.findMany({
    where: { parentId: parent.id, student: { createdById: session.sub } },
    select: { student: { select: { firstName: true, lastName: true } } },
  });

  const password = randomPassword(8);
  const passwordHash = await hashPasswordFor("PARENT", password);
  await prisma.user.update({ where: { id: parent.id }, data: { passwordHash, mustChangePassword: true } });
  try {
    await createNotification({
      userId: parent.id,
      type: "password_reset",
      message: "أُعيدت كلمة سرّك من قِبَل المدرّس. تواصل معه إن لم تطلب ذلك.",
      linkUrl: "/account",
    });
  } catch { /* تجاهل أخطاء الإشعار */ }

  return NextResponse.json({
    card: {
      name: `${parent.firstName} ${parent.lastName}`,
      identifier: parentLoginId(parent),
      password,
    },
    childNames: children.map((c) => `${c.student.firstName} ${c.student.lastName}`),
  });
}

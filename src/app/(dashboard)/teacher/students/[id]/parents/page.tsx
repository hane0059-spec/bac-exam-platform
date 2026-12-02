// src/app/(dashboard)/teacher/students/[id]/parents/page.tsx
// أولياء أمر طالب: صفحة مستقلّة عن صفحة الإسناد. للمدرّس المُنشئ بإذن إدارة الطلاب فقط.
import Link from "next/link";
import { redirect, notFound } from "next/navigation";
import { getSession } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import DashboardShell from "@/components/DashboardShell";
import TeacherStudentParents from "@/components/teacher/TeacherStudentParents";
import { teacherCanManageStudents } from "@/lib/teacher";
import { ownedStudent } from "@/lib/teacherStudents";
import { MAX_PARENTS_PER_STUDENT, parentLoginId } from "@/lib/teacherParents";
import { getBranding } from "@/lib/branding";

export const dynamic = "force-dynamic";

export default async function StudentParentsPage(props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const session = await getSession();
  if (!session) redirect("/login");
  if (session.role !== "TEACHER") redirect("/");
  if (!(await teacherCanManageStudents(session.sub))) redirect("/teacher/students");

  // الملكية: المدرّس المُنشئ فقط.
  const student = await ownedStudent(session.sub, params.id);
  if (!student) notFound();
  const studentName = `${student.firstName} ${student.lastName}`;

  const [parentRows, ownParents, parentTotal, branding] = await Promise.all([
    // أولياء من إنشاء هذا المدرّس فقط.
    prisma.parentLink.findMany({
      where: { studentId: student.id, parent: { createdById: session.sub } },
      orderBy: { createdAt: "asc" },
      select: { parent: { select: { id: true, firstName: true, lastName: true, email: true } } },
    }),
    prisma.user.findMany({
      where: { role: "PARENT", createdById: session.sub, parentLinks: { none: { studentId: student.id } } },
      orderBy: { firstName: "asc" },
      take: 200,
      select: { id: true, firstName: true, lastName: true },
    }),
    prisma.parentLink.count({ where: { studentId: student.id } }),
    getBranding(),
  ]);

  return (
    <DashboardShell session={session}>
      <div className="mb-6">
        <Link
          href={`/teacher/students/${student.id}`}
          className="-my-2 inline-block py-2 text-base font-semibold text-red-800 hover:text-red-900 hover:underline"
        >
          ← صفحة الطالب
        </Link>
        <h2 className="mt-2 font-display text-xl font-bold">أولياء أمر: {studentName}</h2>
      </div>
      <TeacherStudentParents
        studentId={student.id}
        studentName={studentName}
        linked={parentRows.map((r) => ({
          id: r.parent.id,
          name: `${r.parent.firstName} ${r.parent.lastName}`,
          identifier: parentLoginId(r.parent),
        }))}
        available={ownParents.map((p) => ({ id: p.id, name: `${p.firstName} ${p.lastName}` }))}
        maxParents={MAX_PARENTS_PER_STUDENT - (parentTotal - parentRows.length)}
        brandName={branding.name}
        teacherName={`${session.firstName} ${session.lastName}`}
      />
    </DashboardShell>
  );
}

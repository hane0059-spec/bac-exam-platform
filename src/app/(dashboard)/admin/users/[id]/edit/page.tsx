// src/app/(dashboard)/admin/users/[id]/edit/page.tsx
// المدير: تعديل حساب مدرّس/مدير + إعادة كلمة السرّ.
import Link from "next/link";
import { redirect, notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import DashboardShell from "@/components/DashboardShell";
import UserForm, { type UserInitial } from "@/components/admin/UserForm";
import PasswordResetForm from "@/components/PasswordResetForm";
import DeleteUserButton from "@/components/admin/DeleteUserButton";
import TeacherLifecyclePanel from "@/components/admin/TeacherLifecyclePanel";
import TeacherPurgePanel from "@/components/admin/TeacherPurgePanel";
import TeacherResetCardButton from "@/components/admin/TeacherResetCardButton";
import AdminAddStudentToTeacher from "@/components/admin/AdminAddStudentToTeacher";
import { getAdminContext } from "@/lib/admin";
import { getBranding } from "@/lib/branding";

export const dynamic = "force-dynamic";

export default async function EditUserPage(
  props: {
    params: Promise<{ id: string }>;
  }
) {
  const params = await props.params;
  const ctx = await getAdminContext();
  if (!ctx) redirect("/login");
  const session = ctx.session;

  const user = await prisma.user.findUnique({
    where: { id: params.id },
    include: {
      teacherProfile: {
        select: {
          qualification: true,
          canFileExams: true,
          canEnrichment: true,
          canManageStudents: true,
          isIndependent: true,
          studentLimit: true,
        },
      },
      teacherSubjects: { select: { subjectId: true } },
    },
  });
  if (!user || user.role === "STUDENT") notFound();
  // عزل المؤسّسة: مدير المدرسة يعدّل مستخدمي مؤسّسته فقط.
  if (ctx.isSchoolManager && user.schoolId !== ctx.schoolId) notFound();

  const canManageAdmins = ctx.isSuper;
  if (user.role === "ADMIN" && !canManageAdmins) notFound();

  const subjects = await prisma.subject.findMany({
    select: { id: true, name: true, gradeLevel: { select: { name: true } } },
    orderBy: [{ gradeLevel: { orderNum: "asc" } }, { name: "asc" }],
  });

  // طلاب المدرّس الذين أنشأهم (لتسلسل التعطيل/التفعيل دفعةً).
  const studentCount =
    user.role === "TEACHER"
      ? await prisma.user.count({
          where: { createdById: user.id, role: "STUDENT" },
        })
      : 0;

  const initial: UserInitial = {
    role: user.role as "TEACHER" | "ADMIN",
    firstName: user.firstName,
    lastName: user.lastName,
    gender: user.gender as "MALE" | "FEMALE",
    email: user.email ?? "",
    isActive: user.isActive,
    qualification: user.teacherProfile?.qualification ?? "",
    subjectIds: user.teacherSubjects.map((t) => t.subjectId),
    canFileExams: user.teacherProfile?.canFileExams ?? false,
    canEnrichment: user.teacherProfile?.canEnrichment ?? false,
    canManageStudents: user.teacherProfile?.canManageStudents ?? false,
    isSuperAdmin: user.isSuperAdmin,
    isIndependent: user.teacherProfile?.isIndependent ?? false,
    studentLimit: user.teacherProfile?.studentLimit ?? null,
    creatorNotes: user.creatorNotes ?? "",
    canEditNotes: user.createdById === session.sub,
  };

  return (
    <DashboardShell session={session}>
      <div className="mb-6">
        <Link href="/admin/users" className="-my-2 inline-block py-2 text-base font-semibold text-red-800 hover:text-red-900 hover:underline">
          ← المستخدمون
        </Link>
        <h2 className="mt-2 font-display text-xl font-bold">
          تعديل: {user.firstName} {user.lastName}
        </h2>
      </div>
      <div className="space-y-5">
        <UserForm
          mode="edit"
          userId={user.id}
          subjects={subjects}
          initial={initial}
          canManageAdmins={canManageAdmins}
        />
        {user.role === "TEACHER" && user.isActive && (
          <AdminAddStudentToTeacher
            teacherId={user.id}
            subjects={subjects
              .filter((s) => user.teacherSubjects.some((t) => t.subjectId === s.id))
              .map((s) => ({ id: s.id, name: `${s.name} — ${s.gradeLevel.name}` }))}
          />
        )}
        <PasswordResetForm endpoint={`/api/admin/users/${user.id}/password`} />
        {/* بطاقة دخول (كلمة عشوائية + QR): للمدرّسين فقط، كحال بطاقة الطالب. */}
        {user.role === "TEACHER" && (
          <TeacherResetCardButton
            userId={user.id}
            teacherName={`${user.firstName} ${user.lastName}`}
            brandName={(await getBranding()).name}
            issuerName={`${session.firstName} ${session.lastName}`}
          />
        )}
        {/* دورة حياة الحساب (تعطيل/تفعيل + تسلسل للطلاب): للمدرّس، ليس النفس ولا المدير العام. */}
        {user.role === "TEACHER" &&
          user.id !== session.sub &&
          !user.isSuperAdmin && (
            <TeacherLifecyclePanel
              userId={user.id}
              isActive={user.isActive}
              studentCount={studentCount}
            />
          )}
        {/* حذف كامل مع كل ما أنشأه: للمدرّسين فقط (ليس النفس ولا المدير العام). */}
        {user.role === "TEACHER" && user.id !== session.sub && !user.isSuperAdmin && (
          <TeacherPurgePanel userId={user.id} />
        )}
        {/* حذف الحساب: ليس النفس ولا المدير العام للمنصّة. */}
        {user.id !== session.sub && !user.isSuperAdmin && (
          <DeleteUserButton
            userId={user.id}
            userName={`${user.firstName} ${user.lastName}`}
          />
        )}
      </div>
    </DashboardShell>
  );
}

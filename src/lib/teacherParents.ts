// src/lib/teacherParents.ts
// ربط وليّ الأمر بأبناء من جهة المدرّس (بإذن إدارة الطلاب، وللطلاب الذين أنشأهم المدرّس نفسه فقط).
// بلا تغيير مخطط: الأولياء يُنشَؤون بـ`createdById = المدرّس` ويُربَطون عبر `ParentLink` نفسه الذي يستعمله المدير.
// قاعدة الخصوصية: المدرّس لا يرى ولا يدير إلا أولياء أنشأهم هو (حتى لو ربطهم المدير بطالبه).
import { prisma } from "@/lib/prisma";

/** أقصى عدد أولياء لطالب واحد. */
export const MAX_PARENTS_PER_STUDENT = 5;

/** وليّ أمر أنشأه هذا المدرّس (وإلا null) — لا يُفرَّق بين «غير موجود» و«ليس لك». */
export async function ownedParent(teacherId: string, parentId: string) {
  const parent = await prisma.user.findUnique({
    where: { id: parentId },
    select: {
      id: true,
      role: true,
      createdById: true,
      schoolId: true,
      firstName: true,
      lastName: true,
      email: true,
    },
  });
  if (!parent || parent.role !== "PARENT" || parent.createdById !== teacherId) return null;
  return parent;
}

/**
 * الوليّ بلا بريد يدخل باسمه الكامل، والدخول بالاسم يفشل إن تطابق الاسم مع حساب آخر (التباس).
 * - وليّ جديد بلا بريد: يُرفَض إن وُجد أيّ حساب بالاسم نفسه.
 * - وليّ جديد ببريد: يُرفَض فقط إن وُجد وليّ بلا بريد بالاسم نفسه (يعتمد على الدخول بالاسم فلا نُفسده).
 */
export async function nameLoginConflict(
  firstName: string,
  lastName: string,
  hasEmail: boolean
): Promise<boolean> {
  const found = await prisma.user.findFirst({
    where: { firstName, lastName, ...(hasEmail ? { role: "PARENT", email: null } : {}) },
    select: { id: true },
  });
  return !!found;
}

/** معرّف الدخول المعروض على بطاقة الوليّ: بريده إن وُجد وإلا اسمه الكامل. */
export function parentLoginId(p: { firstName: string; lastName: string; email: string | null }): string {
  return p.email || `${p.firstName} ${p.lastName}`;
}

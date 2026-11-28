// src/lib/teacherStudents.ts
// منطق إدارة المدرّس لطلابه: الحراسة (المُنشئ فقط)، توليد رمز الطالب، والتحقّق.
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { withAdvisoryLock } from "@/lib/dbLock";

/** «طلاب المدرّس»: من أنشأهم، أو المسجَّلون عنده تسجيلاً فعّالاً (ومنهم المضافون برمزهم). */
export function teacherStudentWhere(teacherId: string): Prisma.UserWhereInput[] {
  return [
    { createdById: teacherId },
    { studentEnrollments: { some: { teacherId, isActive: true } } },
  ];
}

/** عدد طلاب المدرّس (أساس حدّ الاشتراك): المضاف برمزه يُحسَب كالمُنشأ. */
export function countTeacherStudents(
  teacherId: string,
  db: Prisma.TransactionClient | typeof prisma = prisma
): Promise<number> {
  return db.user.count({ where: { role: "STUDENT", OR: teacherStudentWhere(teacherId) } });
}

/** الطالب مشترك مع مدرّس آخر: مسجَّل عنده، أو مُسنَد له اختباره، أو أدّاه. */
export function sharedWithOthersWhere(teacherId: string): Prisma.UserWhereInput[] {
  return [
    { studentEnrollments: { some: { teacherId: { not: teacherId } } } },
    { assignments: { some: { quiz: { creatorId: { not: teacherId } } } } },
    { examSessions: { some: { quiz: { creatorId: { not: teacherId } } } } },
  ];
}

export async function isSharedStudent(teacherId: string, studentId: string): Promise<boolean> {
  const n = await prisma.user.count({
    where: { id: studentId, OR: sharedWithOthersWhere(teacherId) },
  });
  return n > 0;
}

/**
 * «إزالة من قائمتي» دون حذف الحساب: يُلغى تسجيله عند المدرّس وإسناداته التي لم يؤدِّها، ويُفصَل إن كان منشئه.
 * الحساب ونتائجه (عند هذا المدرّس وغيره) تبقى.
 */
export async function detachStudent(teacherId: string, studentId: string) {
  const taken = await prisma.examSession.findMany({
    where: { studentId, quiz: { creatorId: teacherId } },
    select: { quizId: true },
  });
  await prisma.$transaction([
    prisma.studentEnrollment.deleteMany({ where: { studentId, teacherId } }),
    prisma.quizAssignment.deleteMany({
      where: {
        studentId,
        quiz: { creatorId: teacherId },
        quizId: { notIn: taken.map((t) => t.quizId) },
      },
    }),
    // ملاحظات المُنشئ خاصّة به فتُمحى مع فصله.
    prisma.user.updateMany({
      where: { id: studentId, createdById: teacherId },
      data: { createdById: null, creatorNotes: null },
    }),
  ]);
}

/** يسجّل الطالب في مادة المدرّس، أو يعيد تفعيل تسجيل سابق. */
export async function enrollStudent(
  db: Prisma.TransactionClient | typeof prisma,
  studentId: string,
  teacherId: string,
  subjectId: string,
  academicYear: string,
  groupName: string | null
) {
  const prior = await db.studentEnrollment.findFirst({ where: { studentId, teacherId, subjectId } });
  if (prior) {
    await db.studentEnrollment.update({
      where: { id: prior.id },
      data: { isActive: true, ...(groupName ? { groupName } : {}) },
    });
  } else {
    await db.studentEnrollment.create({
      data: { studentId, teacherId, subjectId, academicYear, groupName },
    });
  }
}

/**
 * تسجيل طالب موجود عند مدرّس مع فرض حدّ طلابه (لا يُحسب من هو طالبه أصلاً)، تحت قفل إنشاء الطلاب نفسه.
 * `false` = بلغ المدرّس حدّه. الحراسة (من يسمح له) على المستدعي.
 */
export async function enrollWithinLimit(
  studentId: string,
  teacherId: string,
  subjectId: string,
  groupName: string | null
): Promise<boolean> {
  const academicYear = await academicYearFor(teacherId, subjectId);
  return withStudentCreateLock(async (tx) => {
    const mine = await tx.user.count({ where: { id: studentId, OR: teacherStudentWhere(teacherId) } });
    if (mine === 0) {
      const left = await remainingStudentQuota(teacherId, tx);
      if (left !== undefined && left < 1) return false;
    }
    await enrollStudent(tx, studentId, teacherId, subjectId, academicYear, groupName);
    return true;
  });
}

/** يُعيد الطالب إن كان من إنشاء هذا المدرّس فقط، وإلا null. */
export async function ownedStudent(teacherId: string, studentId: string) {
  const student = await prisma.user.findUnique({ where: { id: studentId } });
  if (
    !student ||
    student.role !== "STUDENT" ||
    student.createdById !== teacherId
  ) {
    return null;
  }
  return student;
}

/**
 * حذف نهائي لحساب طالب وكل بياناته ضمن معاملة واحدة.
 * يحذف بالترتيب الصحيح لأنّ معظم العلاقات بلا cascade من جهة الطالب:
 * الإجابات قبل الجلسات، ثم المرفقات/الاعتراضات/البلاغات/الإسنادات/التسجيلات،
 * ثم الملفّ الشخصي، ثم المستخدم (روابط الوليّ والإشعارات تُحذف cascade تلقائياً).
 * الحراسة (الملكية/الصلاحية) مسؤوليّة المستدعي.
 */
export async function deleteStudentCompletely(studentId: string) {
  await prisma.$transaction([
    // إجابات جلسات الطالب (StudentAnswer مرتبط بالطالب عبر الجلسة فقط، بلا cascade).
    prisma.studentAnswer.deleteMany({ where: { session: { studentId } } }),
    // الاعتراضات والبلاغات (بلا cascade من جهة الطالب).
    prisma.gradeAppeal.deleteMany({ where: { studentId } }),
    prisma.questionReport.deleteMany({ where: { studentId } }),
    // مرفقات الطالب (رفع صور الإجابات) — تحذف تعليقاتها cascade.
    prisma.attachment.deleteMany({ where: { uploadedById: studentId } }),
    // الجلسات (تحذف ما بقي من مرفقات/اعتراضات مرتبطة بها cascade).
    prisma.examSession.deleteMany({ where: { studentId } }),
    // الإسنادات والتسجيلات.
    prisma.quizAssignment.deleteMany({ where: { studentId } }),
    prisma.studentEnrollment.deleteMany({ where: { studentId } }),
    // تحليلات الأداء (حقل studentId بلا مفتاح أجنبي — تنظيف يدويّ).
    prisma.studentConceptPerformance.deleteMany({ where: { studentId } }),
    // الملفّ الشخصي ثم المستخدم (روابط الوليّ والإشعارات cascade).
    prisma.studentProfile.deleteMany({ where: { userId: studentId } }),
    prisma.user.delete({ where: { id: studentId } }),
  ]);
}

/** السنة الدراسية المعتمدة لمادة المدرّس (أو الحالية افتراضياً). */
export async function academicYearFor(
  teacherId: string,
  subjectId: string
): Promise<string> {
  const ts = await prisma.teacherSubject.findFirst({
    where: { teacherId, subjectId },
    orderBy: { academicYear: "desc" },
    select: { academicYear: true },
  });
  if (ts) return ts.academicYear;
  const y = new Date().getFullYear();
  return `${y}-${y + 1}`;
}

/**
 * المتبقّي من حدّ طلاب المدرّس المستقلّ (undefined = بلا حدّ).
 * يُفرَض على الخادم في كل مسار ينشئ طلاباً للمدرّس.
 */
export async function remainingStudentQuota(
  teacherId: string,
  db: Prisma.TransactionClient | typeof prisma = prisma
): Promise<number | undefined> {
  const profile = await db.teacherProfile.findUnique({
    where: { userId: teacherId },
    select: { isIndependent: true, studentLimit: true },
  });
  if (!profile?.isIndependent || profile.studentLimit == null) return undefined;
  const current = await countTeacherStudents(teacherId, db);
  return Math.max(0, profile.studentLimit - current);
}

/**
 * يُسلسل إنشاء الطلاب التفاعلي (فحص حدّ الاشتراك + توليد الرمز التسلسلي + الإنشاء): بدونه تحسب الطلبات
 * المتوازية الرمز نفسه فتتصادم وتستنفد محاولاتها (500) وتتجاوز حدّ الطلاب.
 * **داخل الدالة استعمل عميل المعاملة `tx` فقط** (لا `prisma` العامّ): المعاملة تحتجز الاتصال، وعلى Vercel
 * connection_limit=1 فيُعلَّق أي استعلام عامّ داخلها حتى المهلة. وخطأ تصادم الرمز يُبطل المعاملة فيُعاد القفل من الخارج.
 */
export function withStudentCreateLock<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  // مهلة أطول: صفٌّ كاملٌ قد يسجّل معاً فيقف الطلب في الطابور خلف عشرات المحاولات القصيرة.
  return withAdvisoryLock("student-create", fn, 25_000);
}

/** رمز طالب تسلسلي فريد: التالي بعد الأكبر الحالي (S-1002 ...). */
export async function nextStudentCode(
  db: Prisma.TransactionClient | typeof prisma = prisma
): Promise<string> {
  // أكبر رقم في الرموز (أول مجموعة أرقام في كل رمز) باستعلام تجميعي واحد بدل جلب كل الرموز: يقصّر زمن الإمساك بقفل الإنشاء.
  const rows = await db.$queryRaw<{ max: bigint | null }[]>`
    SELECT MAX(CAST(m AS bigint)) AS max
    FROM (SELECT substring(student_code from '\\d+') AS m FROM student_profiles) t
    WHERE m IS NOT NULL AND length(m) <= 15`;
  const top = rows[0]?.max != null ? Number(rows[0].max) : 0;
  return `S-${Math.max(1000, top) + 1}`;
}

const genderEnum = z.enum(["MALE", "FEMALE"]);
// بريد اختياري: السلسلة الفارغة تُعامَل كغياب.
const optionalEmail = z.preprocess(
  (v) => (v === "" || v == null ? undefined : v),
  z.string().trim().email("بريد إلكتروني غير صالح").optional()
);

export const studentCreateSchema = z.object({
  email: optionalEmail,
  password: z.string().min(6, "كلمة السر 6 أحرف على الأقل"),
  firstName: z.string().trim().min(1, "الاسم الأول مطلوب"),
  lastName: z.string().trim().min(1, "الاسم الأخير مطلوب"),
  fatherName: z.string().trim().min(1, "اسم الأب مطلوب"),
  motherName: z.string().trim().optional(),
  gender: genderEnum,
  gradeLevelId: z.string().min(1, "الصفّ مطلوب"),
  address: z.string().trim().optional(),
  studentPhone: z.string().trim().optional(),
  parentPhone: z.string().trim().optional(),
  enrollmentYear: z
    .number()
    .int()
    .min(2000)
    .max(2100)
    .default(new Date().getFullYear()),
  subjectId: z.string().min(1, "المادة مطلوبة"),
  groupName: z.string().trim().max(60, "اسم المجموعة طويل").optional(),
  creatorNotes: z.string().trim().max(5000).optional(),
});

export const studentUpdateSchema = z.object({
  email: optionalEmail,
  firstName: z.string().trim().min(1, "الاسم الأول مطلوب"),
  lastName: z.string().trim().min(1, "الاسم الأخير مطلوب"),
  fatherName: z.string().trim().min(1, "اسم الأب مطلوب"),
  motherName: z.string().trim().optional(),
  gender: genderEnum,
  gradeLevelId: z.string().min(1, "الصفّ مطلوب"),
  address: z.string().trim().optional(),
  studentPhone: z.string().trim().optional(),
  parentPhone: z.string().trim().optional(),
  isActive: z.boolean().default(true),
  creatorNotes: z.string().trim().max(5000).optional(),
});

export const passwordSchema = z.object({
  password: z.string().min(6, "كلمة السر 6 أحرف على الأقل"),
});

export type StudentCreateInput = z.infer<typeof studentCreateSchema>;
export type StudentUpdateInput = z.infer<typeof studentUpdateSchema>;

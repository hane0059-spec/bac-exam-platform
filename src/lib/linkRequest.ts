// src/lib/linkRequest.ts
// «إضافة طالب موجود برمزه»: المدرّس يُدخل رمز الطالب، ولا يُضاف إلا بموافقة الطالب من حسابه (الرموز تسلسلية
// تُخمَّن، والطلاب قُصّر). بلا تغيير مخطط: كل طلب صفّ في AppSetting بمفتاح `linkreq:{رمز}:{مدرّس}:{مادة}`.
// **لا يكشف الردّ للمدرّس وجود الرمز ولا اسم صاحبه**. الحراسة (دور المستدعي) في المسارات.
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { createNotification } from "@/lib/notifications";
import { roleLabel } from "@/lib/gender";
import {
  academicYearFor,
  remainingStudentQuota,
  teacherStudentWhere,
  withStudentCreateLock,
} from "@/lib/teacherStudents";
import { teacherCanManageStudents, teacherTeachesSubject } from "@/lib/teacher";
import {
  LINK_PREFIX,
  MAX_PENDING,
  isLive,
  linkKey,
  parseLinkKey,
  parseLinkRecord,
  type LinkRecord,
  type LinkStatus,
} from "@/lib/linkRequestShared";

interface StoredRequest {
  key: string;
  code: string;
  teacherId: string;
  subjectId: string;
  record: LinkRecord;
}

/** السجلّات السارية المطابقة؛ المنتهية تُمحى بمفاتيحها المحدَّدة. */
async function readRequests(where: { startsWith: string; contains?: string }): Promise<StoredRequest[]> {
  const rows = await prisma.appSetting.findMany({ where: { key: where } });
  const now = Date.now();
  const live: StoredRequest[] = [];
  const dead: string[] = [];
  for (const row of rows) {
    const parts = parseLinkKey(row.key);
    const record = parseLinkRecord(row.value);
    if (!parts || !record || !isLive(record, now)) dead.push(row.key);
    else live.push({ key: row.key, ...parts, record });
  }
  if (dead.length) await prisma.appSetting.deleteMany({ where: { key: { in: dead } } });
  return live;
}

const teacherRequests = async (teacherId: string) =>
  (await readRequests({ startsWith: LINK_PREFIX, contains: `:${teacherId}:` })).filter(
    (r) => r.teacherId === teacherId
  );

async function save(key: string, record: LinkRecord) {
  const value = JSON.stringify(record);
  await prisma.appSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
}

export type CreateLinkResult =
  | { ok: true; status: "sent" | "pending" | "enrolled" | "already" }
  | { ok: false; status: number; error: string };

export async function createLinkRequest(
  teacherId: string,
  input: { code: string; subjectId: string; groupName: string | null }
): Promise<CreateLinkResult> {
  const { code, subjectId, groupName } = input;
  const [profile, subject] = await Promise.all([
    prisma.studentProfile.findUnique({
      where: { studentCode: code },
      select: {
        user: {
          select: {
            id: true,
            role: true,
            isActive: true,
            createdById: true,
            studentEnrollments: {
              where: { teacherId, isActive: true },
              select: { subjectId: true },
            },
          },
        },
      },
    }),
    prisma.subject.findUnique({ where: { id: subjectId }, select: { name: true } }),
  ]);
  const student = profile?.user.role === "STUDENT" && profile.user.isActive ? profile.user : null;

  // طالبه أصلاً (أنشأه أو سبق أن وافق): لا حاجة لطلب، ولا كشف لشيء لا يعرفه.
  if (student && (student.createdById === teacherId || student.studentEnrollments.length > 0)) {
    if (student.studentEnrollments.some((e) => e.subjectId === subjectId)) {
      return { ok: true, status: "already" };
    }
    await enroll(prisma, student.id, teacherId, subjectId, await academicYearFor(teacherId, subjectId), groupName);
    return { ok: true, status: "enrolled" };
  }

  // الحدّ والسقف يُفحصان قبل أي تفريع يعتمد على وجود الرمز، فيكون الردّ واحداً.
  const left = await remainingStudentQuota(teacherId);
  if (left !== undefined && left < 1) {
    return { ok: false, status: 403, error: "بلغتَ حدّ الطلاب المسموح في اشتراكك." };
  }
  const existing = await teacherRequests(teacherId);
  const key = linkKey(code, teacherId, subjectId);
  const same = existing.find((r) => r.key === key);
  if (same?.record.status === "rejected") {
    return { ok: false, status: 409, error: "لم يوافق الطالب على طلبك السابق لهذه المادة. يمكنك إعادة المحاولة بعد أسبوع." };
  }
  if (same) {
    await save(key, { ...same.record, groupName });
    return { ok: true, status: "pending" };
  }
  if (existing.filter((r) => r.record.status === "pending").length >= MAX_PENDING) {
    return { ok: false, status: 429, error: "لديك طلبات كثيرة قيد الانتظار. ألغِ بعضها أولاً." };
  }

  await save(key, {
    studentId: student?.id ?? null,
    groupName,
    status: "pending",
    at: new Date().toISOString(),
  });
  if (student) await notifyStudent(student.id, teacherId, subject?.name ?? "");
  return { ok: true, status: "sent" };
}

/** إشعار الطالب بالطلب، مرّة في اليوم لكل (مدرّس، مادة) كي لا يُزعَج بالإلغاء وإعادة الإرسال. */
async function notifyStudent(studentId: string, teacherId: string, subjectName: string) {
  const teacher = await prisma.user.findUnique({
    where: { id: teacherId },
    select: { firstName: true, lastName: true, gender: true },
  });
  if (!teacher) return;
  const message = `${roleLabel("TEACHER", teacher.gender)} «${teacher.firstName} ${teacher.lastName}» يطلب إضافتك إلى طلابه في مادة «${subjectName}»`;
  const recent = await prisma.notification.findFirst({
    where: {
      userId: studentId,
      type: "LINK_REQUEST",
      message,
      createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
    },
    select: { id: true },
  });
  if (recent) return;
  await createNotification({ userId: studentId, type: "LINK_REQUEST", message, linkUrl: "/student" }).catch(() => {});
}

export interface TeacherLinkRow {
  code: string;
  subjectId: string;
  subjectName: string;
  status: LinkStatus;
}

/** طلبات المدرّس كما يراها: رمز ومادة وحالة فقط (بلا أسماء). */
export async function listTeacherLinkRequests(teacherId: string): Promise<TeacherLinkRow[]> {
  const rows = await teacherRequests(teacherId);
  if (rows.length === 0) return [];
  const subjects = await prisma.subject.findMany({
    where: { id: { in: rows.map((r) => r.subjectId) } },
    select: { id: true, name: true },
  });
  const names = new Map(subjects.map((s) => [s.id, s.name]));
  return rows
    .sort((a, b) => b.record.at.localeCompare(a.record.at))
    .map((r) => ({
      code: r.code,
      subjectId: r.subjectId,
      subjectName: names.get(r.subjectId) ?? "",
      status: r.record.status,
    }));
}

/** إلغاء طلب معلّق فقط (المرفوض يبقى حتى تنقضي مهلته، فلا يُلتفّ عليها بالإلغاء). */
export async function cancelLinkRequest(teacherId: string, code: string, subjectId: string) {
  const key = linkKey(code, teacherId, subjectId);
  const row = await prisma.appSetting.findUnique({ where: { key } });
  if (row && parseLinkRecord(row.value)?.status === "pending") {
    await prisma.appSetting.deleteMany({ where: { key } });
  }
}

export interface StudentLinkRow {
  teacherId: string;
  subjectId: string;
  teacherName: string;
  teacherLabel: string;
  subjectName: string;
}

async function myCode(studentId: string): Promise<string | null> {
  const p = await prisma.studentProfile.findUnique({
    where: { userId: studentId },
    select: { studentCode: true },
  });
  return p?.studentCode ?? null;
}

/** الطلبات المعلّقة الموجَّهة لهذا الطالب (بمعرّفه لا برمزه وحده: رمز محذوف قد يُعاد استعماله). */
export async function listStudentLinkRequests(studentId: string): Promise<StudentLinkRow[]> {
  const code = await myCode(studentId);
  if (!code) return [];
  const rows = (await readRequests({ startsWith: `${LINK_PREFIX}${code}:` })).filter(
    (r) => r.record.studentId === studentId && r.record.status === "pending"
  );
  if (rows.length === 0) return [];
  const [teachers, subjects] = await Promise.all([
    prisma.user.findMany({
      where: { id: { in: rows.map((r) => r.teacherId) }, role: "TEACHER", isActive: true },
      select: { id: true, firstName: true, lastName: true, gender: true },
    }),
    prisma.subject.findMany({
      where: { id: { in: rows.map((r) => r.subjectId) } },
      select: { id: true, name: true },
    }),
  ]);
  const out: StudentLinkRow[] = [];
  for (const r of rows) {
    const t = teachers.find((x) => x.id === r.teacherId);
    const s = subjects.find((x) => x.id === r.subjectId);
    if (!t || !s) continue;
    out.push({
      teacherId: t.id,
      subjectId: s.id,
      teacherName: `${t.firstName} ${t.lastName}`,
      teacherLabel: roleLabel("TEACHER", t.gender),
      subjectName: s.name,
    });
  }
  return out;
}

export type RespondResult = { ok: true } | { ok: false; status: number; error: string };

export async function respondToLinkRequest(
  studentId: string,
  input: { teacherId: string; subjectId: string; accept: boolean }
): Promise<RespondResult> {
  const gone: RespondResult = { ok: false, status: 404, error: "الطلب لم يعد متاحاً." };
  const { teacherId, subjectId, accept } = input;
  const code = await myCode(studentId);
  if (!code) return gone;
  const key = linkKey(code, teacherId, subjectId);
  const row = await prisma.appSetting.findUnique({ where: { key } });
  const record = row ? parseLinkRecord(row.value) : null;
  if (!record || record.studentId !== studentId || record.status !== "pending" || !isLive(record, Date.now())) {
    return gone;
  }

  if (!accept) {
    await save(key, { ...record, status: "rejected", at: new Date().toISOString() });
    await createNotification({
      userId: teacherId,
      type: "LINK_REJECTED",
      message: `لم تتمّ الموافقة على طلب إضافة صاحب الرمز ${code}`,
      linkUrl: "/teacher/students",
    }).catch(() => {});
    return { ok: true };
  }

  // صلاحية المدرّس تُفحَص لحظة الموافقة (قد تُسحَب بعد إرسال الطلب).
  const [teacher, canManage, teaches, academicYear] = await Promise.all([
    prisma.user.findUnique({ where: { id: teacherId }, select: { role: true, isActive: true } }),
    teacherCanManageStudents(teacherId),
    teacherTeachesSubject(teacherId, subjectId),
    academicYearFor(teacherId, subjectId),
  ]);
  if (teacher?.role !== "TEACHER" || !teacher.isActive || !canManage || !teaches) return gone;

  // الحدّ والتسجيل تحت قفل إنشاء الطلاب نفسه (بعميل المعاملة فقط).
  const outcome = await withStudentCreateLock(async (tx) => {
    const still = await tx.appSetting.findUnique({ where: { key } });
    if (!still) return "gone" as const;
    const mine = await tx.user.count({ where: { id: studentId, OR: teacherStudentWhere(teacherId) } });
    if (mine === 0) {
      const left = await remainingStudentQuota(teacherId, tx);
      if (left !== undefined && left < 1) return "full" as const;
    }
    await enroll(tx, studentId, teacherId, subjectId, academicYear, record.groupName);
    await tx.appSetting.delete({ where: { key } });
    return "ok" as const;
  });
  if (outcome === "gone") return gone;
  if (outcome === "full") {
    return { ok: false, status: 409, error: "بلغ المدرّس حدّ الطلاب المسموح — تواصل معه." };
  }
  await createNotification({
    userId: teacherId,
    type: "LINK_ACCEPTED",
    message: `وافق صاحب الرمز ${code} على طلبك وأُضيف إلى طلابك`,
    linkUrl: `/teacher/students/${studentId}`,
  }).catch(() => {});
  return { ok: true };
}

/** يسجّل الطالب في مادة المدرّس، أو يعيد تفعيل تسجيل سابق. */
async function enroll(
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

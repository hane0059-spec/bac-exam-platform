// src/lib/linkRequestShared.ts
// دوال نقيّة لطلبات «إضافة طالب موجود برمزه»: توحيد الرمز، مفتاح الطلب، قراءة سجلّه، وصلاحيته الزمنية.
import { codeCandidates } from "@/lib/studentCredentials";

export const LINK_PREFIX = "linkreq:";
/** يبقى الطلب المعلّق صالحاً أسبوعين ثم يسقط. */
export const PENDING_TTL_MS = 14 * 24 * 60 * 60 * 1000;
/** بعد رفض الطالب لا يُعاد الطلب (للمادة نفسها) قبل أسبوع. */
export const REJECT_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;
/** أقصى طلبات قائمة للمدرّس الواحد. */
export const MAX_PENDING = 50;

export type LinkStatus = "pending" | "rejected";

export interface LinkRecord {
  /** null = لا طالب بهذا الرمز؛ يُحفظ الطلب مع ذلك كي لا يكشف الردّ وجود الرمز. */
  studentId: string | null;
  groupName: string | null;
  status: LinkStatus;
  /** وقت الإنشاء (pending) أو الرفض (rejected). */
  at: string;
}

/** رمز طالب موحَّد (S-1002) ممّا كتبه المدرّس، أو null إن لم يكن رمز طالب. */
export function canonicalStudentCode(input: string): string | null {
  return codeCandidates(input).find((c) => /^S-\d{1,12}$/.test(c)) ?? null;
}

export function linkKey(code: string, teacherId: string, subjectId: string): string {
  return `${LINK_PREFIX}${code}:${teacherId}:${subjectId}`;
}

export function parseLinkKey(key: string): { code: string; teacherId: string; subjectId: string } | null {
  if (!key.startsWith(LINK_PREFIX)) return null;
  const parts = key.slice(LINK_PREFIX.length).split(":");
  if (parts.length !== 3 || parts.some((p) => !p)) return null;
  const [code, teacherId, subjectId] = parts;
  return { code, teacherId, subjectId };
}

export function parseLinkRecord(value: string): LinkRecord | null {
  try {
    const v = JSON.parse(value) as Partial<LinkRecord>;
    if (v.status !== "pending" && v.status !== "rejected") return null;
    if (typeof v.at !== "string" || Number.isNaN(Date.parse(v.at))) return null;
    return {
      studentId: typeof v.studentId === "string" ? v.studentId : null,
      groupName: typeof v.groupName === "string" && v.groupName ? v.groupName : null,
      status: v.status,
      at: v.at,
    };
  } catch {
    return null;
  }
}

/** هل ما زال السجلّ سارياً؟ (المعلّق أسبوعين، والمرفوض أسبوعاً). */
export function isLive(record: LinkRecord, nowMs: number): boolean {
  const ttl = record.status === "pending" ? PENDING_TTL_MS : REJECT_COOLDOWN_MS;
  return nowMs - Date.parse(record.at) < ttl;
}

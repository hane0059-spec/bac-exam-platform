// src/app/api/teacher/students/link/route.ts
// POST: طلب إضافة طالب موجود برمزه (يحتاج موافقته). DELETE: إلغاء طلب معلّق.
import { NextResponse } from "next/server";
import { z } from "zod";
import { getTeacherSession, teacherCanManageStudents, teacherTeachesSubject } from "@/lib/teacher";
import { checkRateLimit } from "@/lib/rateLimit";
import { canonicalStudentCode } from "@/lib/linkRequestShared";
import { cancelLinkRequest, createLinkRequest } from "@/lib/linkRequest";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  code: z.string().trim().min(1, "أدخل رمز الطالب").max(30),
  subjectId: z.string().min(1, "المادة مطلوبة"),
  groupName: z.string().trim().max(60, "اسم المجموعة طويل").optional(),
});

async function guard() {
  const session = await getTeacherSession();
  if (!session) {
    return { error: NextResponse.json({ error: "غير مخوّل" }, { status: 401 }) };
  }
  if (!(await teacherCanManageStudents(session.sub))) {
    return {
      error: NextResponse.json(
        { error: "إدارة الطلاب غير مفعّلة لحسابك — اطلبها من إدارة المؤسّسة." },
        { status: 403 }
      ),
    };
  }
  return { session };
}

export async function POST(req: Request) {
  const g = await guard();
  if (!g.session) return g.error;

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
  if (!(await teacherTeachesSubject(g.session.sub, subjectId))) {
    return NextResponse.json({ error: "لا تملك صلاحية على هذه المادة" }, { status: 403 });
  }
  if (!checkRateLimit(`linkreq:${g.session.sub}`, 40, 60 * 60 * 1000)) {
    return NextResponse.json({ error: "طلبات كثيرة، حاول بعد قليل." }, { status: 429 });
  }

  const result = await createLinkRequest(g.session.sub, {
    code,
    subjectId,
    groupName: groupName || null,
  });
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }
  return NextResponse.json({ status: result.status, code });
}

export async function DELETE(req: Request) {
  const g = await guard();
  if (!g.session) return g.error;
  const url = new URL(req.url);
  const code = canonicalStudentCode(url.searchParams.get("code") ?? "");
  const subjectId = url.searchParams.get("subjectId") ?? "";
  if (!code || !subjectId || subjectId.includes(":")) {
    return NextResponse.json({ error: "طلب غير صالح" }, { status: 400 });
  }
  await cancelLinkRequest(g.session.sub, code, subjectId);
  return NextResponse.json({ ok: true });
}

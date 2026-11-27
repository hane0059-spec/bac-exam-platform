// src/app/api/student/link-requests/route.ts
// POST: ردّ الطالب (قبول/رفض) على طلب مدرّس إضافته. الطلب يُحدَّد برمز الطالب نفسه من جلسته فلا يمسّ غيره.
import { NextResponse } from "next/server";
import { z } from "zod";
import { getStudentSession } from "@/lib/exam";
import { respondToLinkRequest } from "@/lib/linkRequest";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const id = z.string().min(1).max(64).regex(/^[^:]+$/);
const schema = z.object({ teacherId: id, subjectId: id, accept: z.boolean() });

export async function POST(req: Request) {
  const session = await getStudentSession();
  if (!session) {
    return NextResponse.json({ error: "غير مخوّل" }, { status: 401 });
  }
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json({ error: "طلب غير صالح" }, { status: 400 });
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: "بيانات غير صالحة" }, { status: 400 });
  }
  const result = await respondToLinkRequest(session.sub, parsed.data);
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.status });
  }
  return NextResponse.json({ ok: true });
}

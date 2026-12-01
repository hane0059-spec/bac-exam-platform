// src/app/api/resources/[id]/file/route.ts
// GET: محتوى ملفّ **عامّ** من «أسئلة وإثراء»، قابل للحفظ على شبكة Vercel. يُوصَل إليه بتوجيه من
// `/api/resources/[id]` (الذي يفحص ويعدّ التنزيل)؛ لا عدّ هنا. الملفّ الخاصّ بمدرّس لا يُبَثّ من هنا أبداً.
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { checkRateLimit, clientIp } from "@/lib/rateLimit";
import { kindOfMime } from "@/lib/resources";
import { resourceResponse, PUBLIC_FILE_CACHE } from "@/lib/resourceResponse";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// قراءة ملفّ كبير (حتى 30MB) من القاعدة وبثّه.
export const maxDuration = 60;

const noStore = { "Cache-Control": "no-store" };

export async function GET(req: Request, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  // لا يصل إلى هنا إلا ما فات ذاكرة الشبكة؛ الحدّ يمنع استنزاف القاعدة بمعاملات استعلام عشوائية.
  if (!checkRateLimit(`resource-file:${clientIp(req)}`, 120, 15 * 60 * 1000)) {
    return NextResponse.json(
      { error: "طلبات كثيرة جداً — انتظر قليلاً ثم أعد المحاولة." },
      { status: 429, headers: noStore },
    );
  }
  const file = await prisma.enrichmentFile.findFirst({
    where: { id: params.id, kind: "FILE", teacherId: null },
    select: { title: true, mimeType: true, data: true },
  });
  if (!file?.data) {
    return NextResponse.json({ error: "غير موجود" }, { status: 404, headers: noStore });
  }
  const wantsDownload = new URL(req.url).searchParams.get("dl") === "1";
  return resourceResponse(file.data, {
    title: file.title,
    mimeType: file.mimeType,
    inline: kindOfMime(file.mimeType) === "image" && !wantsDownload,
    cache: PUBLIC_FILE_CACHE,
  });
}

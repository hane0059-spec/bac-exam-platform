// src/lib/resourceResponse.ts
// ردّ بثّ ملفّ «أسئلة وإثراء» (خادم فقط)، وسياسة حفظ العامّ منه على شبكة Vercel.
// خلفية (2026-12-01): كلّ تنزيل كان يقرأ الملفّ كاملاً من القاعدة، فاستهلك ملفّ 19MB وحده أغلب حصّة النقل
// الشهرية لقاعدة Neon المجانية (تعليقها يوقف الموقع كلّه).
import { NextResponse } from "next/server";
import { safeContentDisposition, streamBytes } from "@/lib/resources";

// فوق هذا الحجم يُبَثّ الملفّ على أجزاء (حدّ الردّ غير المتدفّق في Vercel ≈ 4.5MB)؛ ما دونه يبقى بالمسار القديم المجرَّب.
const STREAM_ABOVE_BYTES = 4 * 1024 * 1024;

/**
 * العامّ: المتصفّح ساعة، وشبكة Vercel يوماً (لا تقرأ القاعدة إلا مرّة في اليوم لكل منطقة). محتوى الملفّ لا يتغيّر
 * لمعرّفه، وحذفه أو إعادته خاصّاً يسري فوراً على رابطه المعتاد (الذي يفحص ثم يوجّه).
 */
export const PUBLIC_FILE_CACHE: Record<string, string> = {
  "Cache-Control": "public, max-age=3600",
  "Vercel-CDN-Cache-Control": "s-maxage=86400",
};

/** الخاصّ بمدرّس: لا يُحفَظ في أي مكان. */
export const PRIVATE_FILE_CACHE: Record<string, string> = { "Cache-Control": "private, no-store" };

export function resourceResponse(
  data: Uint8Array,
  opts: { title: string; mimeType: string; inline: boolean; cache: Record<string, string> },
): NextResponse {
  const bytes = new Uint8Array(data);
  return new NextResponse(bytes.length > STREAM_ABOVE_BYTES ? streamBytes(bytes) : bytes, {
    headers: {
      "Content-Type": opts.mimeType,
      "Content-Length": String(bytes.length),
      "Content-Disposition": safeContentDisposition(opts.title, opts.inline ? "inline" : "attachment"),
      "X-Content-Type-Options": "nosniff",
      ...opts.cache,
    },
  });
}

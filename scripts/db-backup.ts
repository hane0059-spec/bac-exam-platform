// scripts/db-backup.ts
// نسخة احتياطية من قاعدة البيانات (كل الجداول + علاقات متعدّد-لمتعدّد) إلى ملفّ NDJSON مضغوط، بلا pg_dump.
// **لا تشمل محتوى ملفّات «أسئلة وإثراء»** (مؤقّتة بقرار المالك)؛ `-- --with-enrichment` لنسخة تضمّها.
// قراءة فقط من القاعدة. الاستخدام:
//   npm run db:backup                 ← ينشئ نسخة جديدة ويحتفظ بآخر 8
//   npm run db:backup -- --verify ملف ← يتحقّق من سلامة ملفّ نسخة موجود
// متغيّرات اختيارية: BACKUP_DIR (الافتراضي ~/bac-backups)، BACKUP_KEEP (الافتراضي 8).
// الاسترجاع: scripts/db-restore.ts (npm run db:restore).
import fs from "fs";
import os from "os";
import path from "path";
import zlib from "zlib";
import { once } from "events";
import { Prisma, PrismaClient } from "@prisma/client";
import { FILE_RE, FORMAT, loadEnv, lowerFirst, readBackup, serializeRow } from "./backupFormat";
import {
  isStalePartFile,
  isTransientDbError,
  retryDelayMs,
  enrichmentBackupFilter,
} from "../src/lib/backupResilience";

loadEnv();

// الملفّ المؤقّت الجاري كتابته: يُحذف إن قُطعت العملية (إغلاق النافذة/إيقاف الجهاز/Ctrl+C) فلا يبقى `.part` ناقص
// (حدث 2026-11-16: العملية قُطعت وبقي جزء 3.8MB). الإنهاء بقتل قسريّ لا يمكن التقاطه فيُنظَّف عند التشغيل التالي.
let currentTmp: string | null = null;
function cleanupCurrent() {
  if (currentTmp) {
    try {
      fs.rmSync(currentTmp, { force: true });
    } catch {
      /* تجاهل */
    }
    currentTmp = null;
  }
}
process.on("exit", cleanupCurrent);
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"] as const) {
  process.on(sig, () => {
    console.error(`✘ قُطع النسخ (${sig}) — حُذف الملفّ الناقص.`);
    cleanupCurrent();
    process.exit(130);
  });
}

/** يحذف أجزاء `.part` المهجورة (أقدم من 30 دقيقة) من مجلد النسخ؛ لا يمسّ سواها. */
function removeStaleParts(dir: string) {
  const now = Date.now();
  for (const f of fs.readdirSync(dir)) {
    const p = path.join(dir, f);
    try {
      if (isStalePartFile(f, fs.statSync(p).mtimeMs, now)) {
        fs.rmSync(p, { force: true });
        console.log(`   حُذف جزء نسخة ناقص مهجور: ${f}`);
      }
    } catch {
      /* ملفّ اختفى أو مقفل: تجاهل */
    }
  }
}

// DATABASE_URL المحلي صار فرع التطوير (dev)؛ النسخ الاحتياطي يخصّ بيانات **الإنتاج** فيُفضَّل PROD_DATABASE_URL.
// `--dev` يعكس ذلك لنسخ فرع التطوير.
const useDev = process.argv.includes("--dev");
const withEnrichment = process.argv.includes("--with-enrichment");
if (!useDev && process.env.PROD_DATABASE_URL) process.env.DATABASE_URL = process.env.PROD_DATABASE_URL;
// قاعدة Neon المجانية تنام عند الخمول وإيقاظها قد يتجاوز مهلة اتصال Prisma الافتراضية (5 ث) فيفشل أوّل استعلام:
// نرفع المهلة إلى 30 ثانية ما لم تُحدَّد في الرابط، ثم نُسخّن الاتصال بإعادة محاولة قبل البدء.
if (process.env.DATABASE_URL) {
  try {
    const u = new URL(process.env.DATABASE_URL);
    if (!u.searchParams.has("connect_timeout")) u.searchParams.set("connect_timeout", "30");
    process.env.DATABASE_URL = u.toString();
  } catch {
    // رابط غير قياسي: يُترك كما هو.
  }
}

const outDir = process.env.BACKUP_DIR || path.join(os.homedir(), "bac-backups");
const keep = Math.max(2, Number(process.env.BACKUP_KEEP) || 8);

/** صفوف مؤقّتة لا تُنسَخ: أجزاء رفعٍ لم يكتمل. */
const skipRow = (model: string, row: Record<string, unknown>) =>
  model === "AppSetting" && String(row.key ?? "").startsWith("upload:");

/** علاقات متعدّد-لمتعدّد الضمنية (جدول ربط يخفيه Prisma): طرف مالك واحد لكل علاقة. */
function m2mRelations(): { model: string; field: string }[] {
  const models = Prisma.dmmf.datamodel.models;
  const byName = new Map(models.map((m) => [m.name, m]));
  const out: { model: string; field: string }[] = [];
  for (const m of models) {
    for (const f of m.fields) {
      if (f.kind !== "object" || !f.isList) continue;
      const other = byName.get(f.type);
      const back = other?.fields.find(
        (x) => x.relationName === f.relationName && x.isList && !(other.name === m.name && x.name === f.name)
      );
      if (!other || !back) continue;
      // طرف مالك واحد: الأصغر اسماً.
      if (m.name < other.name || (m.name === other.name && f.name < back.name)) {
        out.push({ model: m.name, field: f.name });
      }
    }
  }
  return out;
}

async function backup() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL غير موجود في .env");
  fs.mkdirSync(outDir, { recursive: true });
  removeStaleParts(outDir);
  console.log(
    `المصدر: ${new URL(process.env.DATABASE_URL).hostname.split(".")[0]} (${useDev || !process.env.PROD_DATABASE_URL ? "DATABASE_URL" : "الإنتاج"})`
  );
  const prisma = new PrismaClient();
  for (let i = 0; ; i++) {
    try {
      await prisma.$queryRaw`SELECT 1`;
      break;
    } catch (e) {
      if (i >= 4) throw e;
      console.log(`القاعدة نائمة أو غير متاحة، إعادة المحاولة (${i + 1}/4) …`);
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
  // حارس الاكتمال: عميل Prisma المولَّد قد يكون أقدم من القاعدة (لم يُشغَّل prisma generate بعد تغيير المخطط)،
  // فيسقط من النسخة جداولُ كاملة بصمت (حدث فعلاً: ملفات الإثراء). نقارن جداول القاعدة بنماذج العميل ونرفض النسخ الناقص.
  const known = new Set(
    Prisma.dmmf.datamodel.models.map((m) => (m as { dbName?: string | null }).dbName ?? m.name)
  );
  const dbTables = (
    await prisma.$queryRaw<{ table_name: string }[]>`
      SELECT table_name FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`
  )
    .map((r) => r.table_name)
    .filter((n) => !n.startsWith("_")); // _prisma_migrations وجداول الربط الضمنية (تُنسخ كعلاقات)
  const unknown = dbTables.filter((n) => !known.has(n));
  if (unknown.length > 0) {
    await prisma.$disconnect();
    throw new Error(
      `عميل Prisma قديم: في القاعدة جداول لا يعرفها (${unknown.join(", ")}) وكانت ستسقط من النسخة. ` +
        `أوقف خادم التطوير ثم شغّل «npx prisma generate» وأعد النسخ.`
    );
  }
  const now = new Date();
  const p2 = (n: number) => String(n).padStart(2, "0");
  const name = `bac-backup-${now.getFullYear()}-${p2(now.getMonth() + 1)}-${p2(now.getDate())}_${p2(now.getHours())}${p2(now.getMinutes())}.ndjson.gz`;
  const tmp = path.join(outDir, name + ".part");
  const final = path.join(outDir, name);
  currentTmp = tmp;

  const gz = zlib.createGzip({ level: 6 });
  const ws = fs.createWriteStream(tmp);
  gz.pipe(ws);
  const write = async (s: string) => {
    if (!gz.write(s + "\n")) await once(gz, "drain");
  };

  const counts: Record<string, number> = {};
  try {
    await write(JSON.stringify({ format: FORMAT, createdAt: now.toISOString() }));
    for (const model of Prisma.dmmf.datamodel.models) {
      const delegate = (prisma as unknown as Record<string, any>)[lowerFirst(model.name)];
      const hasBytes = model.fields.some((f) => f.type === "Bytes");
      const hasId = model.fields.some((f) => f.name === "id" && f.isId);
      const take = hasBytes ? 1 : 500; // صفوف البايتات (ملفات حتى 15MB) واحداً واحداً: دفعات كبيرة كانت تُعلّق الاتصال
      let n = 0;
      const where = model.name === "EnrichmentFile" ? enrichmentBackupFilter(withEnrichment) : undefined;
      const emit = async (rows: Record<string, unknown>[]) => {
        for (const row of rows) {
          if (skipRow(model.name, row)) continue;
          await write(`{"m":${JSON.stringify(model.name)},"d":${serializeRow(row)}}`);
          n++;
        }
      };
      if (hasId) {
        let cursor: string | undefined;
        for (;;) {
          const rows: Record<string, unknown>[] = await delegate.findMany({
            take,
            orderBy: { id: "asc" },
            ...(where ? { where } : {}),
            ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
          });
          if (rows.length === 0) break;
          await emit(rows);
          cursor = rows[rows.length - 1].id as string;
          if (rows.length < take) break;
        }
      } else {
        await emit(await delegate.findMany());
      }
      counts[model.name] = n;
      if (process.env.BACKUP_DEBUG) console.error(`  ${model.name}: ${n}`);
    }

    if (!withEnrichment) {
      const skipped = await prisma.enrichmentFile.count({ where: { kind: "FILE" } });
      console.log(`   استُثنيت ملفّات الإثراء (${skipped}) — للتضمين: npm run db:backup -- --with-enrichment`);
    }

    // علاقات متعدّد-لمتعدّد (مثل الخيارات التي اختارها الطالب في إجابته).
    for (const { model, field } of m2mRelations()) {
      const delegate = (prisma as unknown as Record<string, any>)[lowerFirst(model)];
      const key = `${model}.${field}`;
      let n = 0;
      let cursor: string | undefined;
      for (;;) {
        const rows: { id: string; [k: string]: unknown }[] = await delegate.findMany({
          take: 500,
          orderBy: { id: "asc" },
          select: { id: true, [field]: { select: { id: true } } },
          ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        });
        if (rows.length === 0) break;
        for (const r of rows) {
          for (const rel of (r[field] as { id: string }[]) ?? []) {
            await write(JSON.stringify({ m2: key, a: r.id, b: rel.id }));
            n++;
          }
        }
        cursor = rows[rows.length - 1].id;
        if (rows.length < 500) break;
      }
      counts[key] = n;
    }

    await write(JSON.stringify({ end: true, counts }));
    gz.end();
    await once(ws, "finish");
  } catch (e) {
    gz.destroy();
    ws.destroy();
    fs.rmSync(tmp, { force: true });
    throw e;
  } finally {
    await prisma.$disconnect();
  }

  fs.renameSync(tmp, final);
  currentTmp = null;
  const verified = await verify(final);
  const mb = (fs.statSync(final).size / 1024 / 1024).toFixed(1);
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  console.log(`✔ نسخة جديدة: ${final} (${mb}MB، ${total} سجلّاً، ${Object.keys(counts).length} جدولاً/علاقة)`);
  if (!verified) {
    console.error("✘ فشل التحقّق من النسخة — لن تُحذف أي نسخة قديمة.");
    process.exitCode = 1;
    return;
  }
  console.log("✔ التحقّق نجح: الملفّ سليم وأعداد الصفوف مطابقة.");

  // الاحتفاظ بآخر N نسخ — الحذف لملفّات تطابق نمط الاسم الصارم فقط.
  const old = fs
    .readdirSync(outDir)
    .filter((f) => FILE_RE.test(f))
    .sort()
    .reverse()
    .slice(keep);
  for (const f of old) {
    fs.rmSync(path.join(outDir, f), { force: true });
    console.log(`   حُذفت نسخة قديمة: ${f}`);
  }
}

/** يقرأ الملفّ كاملاً: يتحقّق من التنسيق ومن أن الأعداد تطابق الذيل. */
async function verify(file: string): Promise<boolean> {
  try {
    await readBackup(file);
    return true;
  } catch {
    return false;
  }
}

async function main() {
  const i = process.argv.indexOf("--verify");
  if (i >= 0) {
    const f = process.argv[i + 1];
    if (!f || !fs.existsSync(f)) throw new Error("حدّد مسار ملفّ النسخة بعد --verify");
    const ok = await verify(f);
    console.log(ok ? "✔ النسخة سليمة" : "✘ النسخة تالفة أو ناقصة");
    process.exitCode = ok ? 0 : 1;
    return;
  }
  // انقطاع اتصال عابر في منتصف النسخ (شبكة/Neon) ← أعد النسخ من البداية (حتى 3 محاولات بمهل تصاعدية)؛
  // الأخطاء الدائمة (عميل Prisma قديم، رابط ناقص…) تُرمى فوراً بلا إعادة.
  const maxAttempts = Math.max(1, Number(process.env.BACKUP_ATTEMPTS) || 3);
  for (let attempt = 1; ; attempt++) {
    try {
      await backup();
      return;
    } catch (e) {
      cleanupCurrent();
      if (attempt >= maxAttempts || !isTransientDbError(e)) throw e;
      const wait = retryDelayMs(attempt);
      console.error(
        `✘ انقطع الاتصال أثناء النسخ (المحاولة ${attempt}/${maxAttempts}): ${
          e instanceof Error ? e.message.split("\n").map((s) => s.trim()).filter((s) => s && !s.startsWith("Invalid"))[0] ?? "" : e
        }`
      );
      console.error(`   إعادة المحاولة بعد ${Math.round(wait / 1000)} ثانية …`);
      await new Promise((r) => setTimeout(r, wait));
    }
  }
}

main().catch((e) => {
  console.error("✘ فشل النسخ الاحتياطي:", e instanceof Error ? e.message : e);
  process.exit(1);
});

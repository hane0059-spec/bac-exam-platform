import { describe, it, expect } from "vitest";
import { resourceResponse, PUBLIC_FILE_CACHE, PRIVATE_FILE_CACHE } from "./resourceResponse";

const make = (size: number, cache = PUBLIC_FILE_CACHE) =>
  resourceResponse(new Uint8Array(size).fill(7), { title: "ملف.pdf", mimeType: "application/pdf", inline: false, cache });

describe("ردّ ملفّات الإثراء", () => {
  it("العامّ يُحفَظ على الشبكة يوماً، والخاصّ لا يُحفَظ", () => {
    expect(make(10).headers.get("Vercel-CDN-Cache-Control")).toBe("s-maxage=86400");
    expect(make(10).headers.get("Cache-Control")).toBe("public, max-age=3600");
    const p = make(10, PRIVATE_FILE_CACHE);
    expect(p.headers.get("Cache-Control")).toBe("private, no-store");
    expect(p.headers.get("Vercel-CDN-Cache-Control")).toBeNull();
  });

  it("الملفّ الكبير يُبَثّ كاملاً بطوله", async () => {
    const size = 5 * 1024 * 1024 + 3;
    const res = make(size);
    expect(res.headers.get("Content-Length")).toBe(String(size));
    const body = new Uint8Array(await res.arrayBuffer());
    expect(body.length).toBe(size);
    expect(body[size - 1]).toBe(7);
  });
});

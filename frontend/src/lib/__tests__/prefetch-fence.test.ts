// HÀNG RÀO: rê chuột qua menu KHÔNG được tải trước đường nặng (lát A6, docs/GIAM-TAI-DOC-DATABASE-THIET-KE.md mục 17).
//
// "Nặng" lấy từ ĐÚNG bảng phân lớp của máy chủ (backend/src/config/request-lanes.ts) — không chép danh sách sang web,
// để thêm một đường nặng ở máy chủ là hàng rào này tự bắt. Test chạy thật từng mục tải trước với `fetch` giả, ghi lại
// mọi địa chỉ được gọi rồi hỏi máy chủ xếp nó vào lớp nào.
import assert from "node:assert/strict";
import { afterEach, before, beforeEach, describe, it } from "node:test";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { PREFETCHERS, prefetchRoute, type PrefetchClient } from "../prefetch";

// Bảng phân lớp nằm ở gói máy chủ. Nạp lúc chạy bằng đường dẫn tính ra (không `import` tĩnh) để bước kiểm kiểu của
// bản dựng web không phụ thuộc thư mục backend có mặt hay không. Test web luôn chạy từ thư mục frontend.
type Classify = (method: string, path: string) => string | null;
let classifyRequest: Classify;
before(async () => {
  const file = path.resolve(process.cwd(), "../backend/src/config/request-lanes.ts");
  const mod = (await import(pathToFileURL(file).href)) as { classifyRequest: Classify };
  classifyRequest = mod.classifyRequest;
});

const realFetch = globalThis.fetch;
let called: string[] = [];

/** QueryClient giả: chạy ngay queryFn như prefetchQuery thật, nuốt lỗi như prefetchQuery thật. */
function recordingClient(): { qc: PrefetchClient; settled: () => Promise<void> } {
  const pending: Promise<unknown>[] = [];
  const qc = {
    prefetchQuery: (opts: { queryFn?: unknown }) => {
      const fn = opts.queryFn as (() => Promise<unknown>) | undefined;
      const run = Promise.resolve()
        .then(() => fn?.())
        .catch(() => undefined);
      pending.push(run);
      return run.then(() => undefined);
    },
  } as unknown as PrefetchClient;
  return { qc, settled: () => Promise.all(pending).then(() => undefined) };
}

const pathOf = (url: string) => new URL(url, "http://x").pathname;

beforeEach(() => {
  called = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    called.push(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    return new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("tải trước khi rê chuột qua menu", () => {
  it("bảng phân lớp của máy chủ vẫn xếp các báo cáo vào lớp nặng (test này không được xanh vì bảng rỗng)", () => {
    for (const p of ["/api/finance/analytics", "/api/finance/fee-audit", "/api/analytics", "/api/dashboard/summary", "/api/orders", "/api/warehouse/returns"]) {
      assert.equal(classifyRequest("GET", p), "heavy", p);
    }
    for (const p of ["/api/channels", "/api/subscription/me", "/api/products"]) {
      assert.equal(classifyRequest("GET", p), null, p);
    }
  });

  for (const href of Object.keys(PREFETCHERS)) {
    it(`"${href}": có gọi máy chủ, và không lượt nào thuộc lớp nặng`, async () => {
      const { qc, settled } = recordingClient();
      prefetchRoute(qc, href);
      await settled();
      assert.ok(called.length > 0, "mục tải trước mà không gọi gì là mục thừa — xóa nó đi");
      const heavy = called.map(pathOf).filter((p) => classifyRequest("GET", p) !== null);
      assert.deepEqual(heavy, [], `tải trước "${href}" gọi đường nặng: ${heavy.join(", ")}`);
    });
  }

  it("mục không có trong bảng thì không gọi gì", async () => {
    const { qc, settled } = recordingClient();
    prefetchRoute(qc, "/finance/realized-pnl");
    await settled();
    assert.deepEqual(called, []);
  });
});

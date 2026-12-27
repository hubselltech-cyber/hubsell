// ============================================================
// LƯỚI BẮT LỖI BẤT ĐỒNG BỘ CỦA EXPRESS (lát S4, docs/NHIEU-SAN-PHAM-CHAN-LAY-THIET-KE.md) — qua HTTP thật.
//
// Điều phải đúng: một handler / middleware `async` ném lỗi mà KHÔNG tự bắt thì khách nhận 500 từ trình xử lý lỗi
// chung, và tiến trình KHÔNG nhận "unhandledRejection" (thứ làm cả web thoát 25/11/2026).
// ============================================================
import type { AddressInfo } from "net";
import type { Server } from "http";
import express from "express";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { asyncErrorNetEnabled, installAsyncErrorNet, runGuarded } from "../express-async-net";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const unhandled: unknown[] = [];
const onUnhandled = (reason: unknown) => unhandled.push(reason);

let server: Server | null = null;
let url = "";
let downstreamRuns = 0;
const seenByErrorHandler: string[] = [];

beforeAll(async () => {
  process.on("unhandledRejection", onUnhandled);
  expect(installAsyncErrorNet({})).toBe(true);
  expect(installAsyncErrorNet({})).toBe(true); // gọi lại là vô hại
  const app = express();
  // Middleware async ném lỗi TRƯỚC khi trả lời — đúng ca requireChannel 25/11/2026.
  app.get("/middleware-nem", async () => {
    await sleep(5);
    throw Object.assign(new Error("hết kết nối"), { code: "P2024" });
  });
  // Handler async bị từ chối không kèm lỗi.
  app.get("/tu-choi-rong", () => Promise.reject());
  // Handler đã trả lời rồi mới lỗi.
  app.get("/tra-loi-roi-loi", async (_req, res) => {
    res.json({ ok: true });
    await sleep(5);
    throw new Error("lỗi sau khi đã trả lời");
  });
  // Middleware gọi next() rồi mới bị từ chối: lớp sau chỉ được chạy MỘT lần.
  app.get(
    "/next-roi-loi",
    async (_req, _res, next) => {
      next();
      await sleep(5);
      throw new Error("lỗi sau khi đã đi tiếp");
    },
    (_req, res) => {
      downstreamRuns++;
      res.json({ ok: true });
    }
  );
  // Các kiểu handler thường phải chạy đúng như trước.
  app.get("/dong-bo", (_req, res) => res.json({ ok: "sync" }));
  app.get("/async-ok", async (_req, res) => {
    await sleep(5);
    res.json({ ok: "async" });
  });
  app.get("/nem-dong-bo", () => {
    throw new Error("ném đồng bộ");
  });
  const router = express.Router();
  router.use(async (req) => {
    if (req.path === "/trong-router") throw new Error("lỗi trong router con");
  });
  app.use("/con", router);
  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    seenByErrorHandler.push((err as Error).message);
    if (res.headersSent) return;
    res.status(500).json({ error: "Lỗi máy chủ nội bộ" });
  });
  server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(() => {
  seenByErrorHandler.length = 0;
});

afterAll(async () => {
  process.off("unhandledRejection", onUnhandled);
  await new Promise<void>((resolve) => server?.close(() => resolve()));
});

describe("lưới bắt lỗi bất đồng bộ", () => {
  it("middleware async ném lỗi → 500 từ trình xử lý lỗi chung, không có unhandledRejection", async () => {
    const res = await fetch(`${url}/middleware-nem`);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Lỗi máy chủ nội bộ" });
    expect(seenByErrorHandler).toEqual(["hết kết nối"]);
  });

  it("bị từ chối không kèm lỗi vẫn thành một lỗi có nội dung", async () => {
    expect((await fetch(`${url}/tu-choi-rong`)).status).toBe(500);
    expect(seenByErrorHandler).toEqual(["handler bị từ chối không kèm lỗi"]);
  });

  it("lỗi trong router con cũng về trình xử lý lỗi chung", async () => {
    expect((await fetch(`${url}/con/trong-router`)).status).toBe(500);
    expect(seenByErrorHandler).toEqual(["lỗi trong router con"]);
  });

  it("đã trả lời rồi mới lỗi → khách vẫn nhận câu trả lời, không trả lời lần hai", async () => {
    const res = await fetch(`${url}/tra-loi-roi-loi`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    await sleep(40);
    expect(seenByErrorHandler).toEqual(["lỗi sau khi đã trả lời"]);
  });

  it("đã gọi next() rồi mới lỗi → lớp sau chạy đúng MỘT lần, lỗi không được chuyển lần hai", async () => {
    downstreamRuns = 0;
    const res = await fetch(`${url}/next-roi-loi`);
    expect(res.status).toBe(200);
    await sleep(40);
    expect(downstreamRuns).toBe(1);
    expect(seenByErrorHandler).toEqual([]);
  });

  it("handler thường chạy như trước: đồng bộ, async thành công, ném đồng bộ", async () => {
    expect(await (await fetch(`${url}/dong-bo`)).json()).toEqual({ ok: "sync" });
    expect(await (await fetch(`${url}/async-ok`)).json()).toEqual({ ok: "async" });
    expect((await fetch(`${url}/nem-dong-bo`)).status).toBe(500);
    expect(seenByErrorHandler).toEqual(["ném đồng bộ"]);
  });

  it("suốt các ca trên tiến trình không nhận unhandledRejection nào", async () => {
    await sleep(60);
    expect(unhandled).toEqual([]);
  });
});

describe("runGuarded", () => {
  it("chuyển lỗi nhiều nhất một lần, dù handler vừa gọi next(err) vừa bị từ chối", async () => {
    const calls: unknown[] = [];
    const logs: string[] = [];
    runGuarded(
      async (_req, _res, next) => {
        next(new Error("lần một"));
        throw new Error("lần hai");
      },
      { method: "GET", originalUrl: "/x", url: "/x" } as express.Request,
      {} as express.Response,
      (err?: unknown) => calls.push(err),
      (line) => logs.push(line)
    );
    await sleep(10);
    expect(calls.map((e) => (e as Error).message)).toEqual(["lần một"]);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain("SAU khi đã đi tiếp");
  });
});

describe("công tắc", () => {
  it("bật mặc định; ASYNC_ERROR_NET=off thì không gắn", () => {
    expect(asyncErrorNetEnabled({})).toBe(true);
    expect(asyncErrorNetEnabled({ ASYNC_ERROR_NET: " OFF " })).toBe(false);
    expect(asyncErrorNetEnabled({ ASYNC_ERROR_NET: "0" })).toBe(true);
  });
});

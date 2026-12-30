// Ngữ cảnh request (lib/request-context.ts) — hàm thuần trên AsyncLocalStorage.
import { describe, expect, it } from "vitest";

import { currentRequestContext, runInRequestContext, runOutsideRequestContext } from "../request-context";

const A = { ownerKey: "a", path: "/api/a" };
const B = { ownerKey: "b", path: "/api/b" };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("request-context", () => {
  it("ngoài request: không có; trong request: có, kể cả sau await, hẹn giờ và hàm lồng", async () => {
    expect(currentRequestContext()).toBeUndefined();
    await runInRequestContext(A, async () => {
      expect(currentRequestContext()).toEqual(A);
      await sleep(5);
      expect(currentRequestContext()).toEqual(A);
      await Promise.all([1, 2].map(async () => expect(currentRequestContext()).toEqual(A)));
    });
    expect(currentRequestContext()).toBeUndefined();
  });

  it("hai request xen kẽ không lẫn nhau", async () => {
    const seen: string[] = [];
    await Promise.all([
      runInRequestContext(A, async () => {
        await sleep(15);
        seen.push(currentRequestContext()!.ownerKey);
      }),
      runInRequestContext(B, async () => {
        await sleep(5);
        seen.push(currentRequestContext()!.ownerKey);
      }),
    ]);
    expect(seen).toEqual(["b", "a"]);
  });

  it("việc dùng chung thoát ra ngoài ngữ cảnh; request gọi nó vẫn giữ ngữ cảnh của mình", async () => {
    await runInRequestContext(A, async () => {
      const inside = await runOutsideRequestContext(async () => {
        await sleep(5);
        return currentRequestContext();
      });
      expect(inside).toBeUndefined();
      expect(currentRequestContext()).toEqual(A);
    });
  });
});

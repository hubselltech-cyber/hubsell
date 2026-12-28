import { describe, expect, it } from "vitest";
import {
  MAX_LANE_POOL,
  LIGHT_POOL_TIMEOUT_SEC,
  LIGHT_STATEMENT_TIMEOUT_MS,
  ingestPoolSize,
  laneDatabaseUrl,
  lightPoolSize,
  lightStatementTimeoutMs,
  productPoolSize,
  productStatementTimeoutMs,
  resolveDatabaseUrl,
  withPoolParams,
} from "../db-url";

const BASE =
  "postgresql://postgres.abc:p%2Fw%2Ass@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres?sslmode=require";

describe("withPoolParams", () => {
  it("ghép connection_limit + pool_timeout mặc định, giữ nguyên mật khẩu đã mã hóa URL", () => {
    const out = withPoolParams(BASE)!;
    expect(out).toContain("connection_limit=5");
    expect(out).toContain("pool_timeout=30");
    expect(out).toContain("sslmode=require");
    expect(out).toContain("p%2Fw%2Ass@"); // %2F, %2A không bị giải mã
  });

  it("KHÔNG ghi đè tham số đã đặt tay", () => {
    const out = withPoolParams(`${BASE}&connection_limit=12&pool_timeout=7`)!;
    expect(out).toContain("connection_limit=12");
    expect(out).toContain("pool_timeout=7");
    expect(out.match(/connection_limit=/g)?.length).toBe(1);
  });

  it("chuỗi không có query vẫn ghép được", () => {
    const out = withPoolParams("postgres://u:p@localhost:5432/hubsell")!;
    expect(out).toBe("postgres://u:p@localhost:5432/hubsell?connection_limit=5&pool_timeout=30");
  });

  it("bỏ qua chuỗi không phải postgres / rỗng", () => {
    expect(withPoolParams(undefined)).toBeUndefined();
    expect(withPoolParams("file:./dev.db")).toBe("file:./dev.db");
    expect(withPoolParams("not a url")).toBe("not a url");
  });

  it("resolveDatabaseUrl đọc DB_CONNECTION_LIMIT / DB_POOL_TIMEOUT, sai thì về mặc định", () => {
    expect(
      resolveDatabaseUrl({ DATABASE_URL: BASE, DB_CONNECTION_LIMIT: "8", DB_POOL_TIMEOUT: "45" })
    ).toContain("connection_limit=8&pool_timeout=45");
    expect(resolveDatabaseUrl({ DATABASE_URL: BASE, DB_CONNECTION_LIMIT: "abc" })).toContain(
      "connection_limit=5"
    );
    expect(resolveDatabaseUrl({})).toBeUndefined();
  });

  it("DB_STATEMENT_CACHE_SIZE: không đặt → không ghép; đặt số ≥ 0 (kể cả 0) → ghép; sai → bỏ qua", () => {
    expect(resolveDatabaseUrl({ DATABASE_URL: BASE })).not.toContain("statement_cache_size");
    expect(resolveDatabaseUrl({ DATABASE_URL: BASE, DB_STATEMENT_CACHE_SIZE: "20" })).toContain(
      "statement_cache_size=20"
    );
    expect(resolveDatabaseUrl({ DATABASE_URL: BASE, DB_STATEMENT_CACHE_SIZE: "0" })).toContain(
      "statement_cache_size=0"
    );
    for (const bad of ["", " ", "abc", "-1", "2.5"]) {
      expect(resolveDatabaseUrl({ DATABASE_URL: BASE, DB_STATEMENT_CACHE_SIZE: bad })).not.toContain(
        "statement_cache_size"
      );
    }
    // Đặt tay trong chuỗi thắng env
    expect(
      resolveDatabaseUrl({ DATABASE_URL: `${BASE}&statement_cache_size=7`, DB_STATEMENT_CACHE_SIZE: "20" })
    ).toContain("statement_cache_size=7");
  });
});

describe("làn kết nối riêng (lát 1, docs/CHAN-LAY-GIUA-CAC-SHOP-THIET-KE.md)", () => {
  it("INGEST_DB_POOL: không đặt / 0 / sai / quá trần → 0 (không tách làn); số hợp lệ → đúng số đó", () => {
    for (const off of [undefined, "", "0", "-1", "2.5", "abc", String(MAX_LANE_POOL + 1)]) {
      expect(ingestPoolSize({ INGEST_DB_POOL: off })).toBe(0);
    }
    expect(ingestPoolSize({ INGEST_DB_POOL: "3" })).toBe(3);
    expect(ingestPoolSize({ INGEST_DB_POOL: String(MAX_LANE_POOL) })).toBe(MAX_LANE_POOL);
  });

  it("chuỗi của làn: cùng database, connection_limit = cỡ làn, giữ pool_timeout + sslmode + mật khẩu", () => {
    const out = laneDatabaseUrl(3, { DATABASE_URL: BASE })!;
    expect(out).toContain("connection_limit=3");
    expect(out).toContain("pool_timeout=30");
    expect(out).toContain("sslmode=require");
    expect(out).toContain("p%2Fw%2Ass");
    expect(new URL(out).host).toBe(new URL(BASE).host);
  });

  it("ĐÈ connection_limit đặt tay trong chuỗi — không thì làn to bằng bể chính", () => {
    const manual = `${BASE}&connection_limit=5&pool_timeout=30`;
    expect(resolveDatabaseUrl({ DATABASE_URL: manual })).toContain("connection_limit=5");
    const out = laneDatabaseUrl(3, { DATABASE_URL: manual, DB_CONNECTION_LIMIT: "8" })!;
    expect(new URL(out).searchParams.getAll("connection_limit")).toEqual(["3"]);
  });

  it("không có DATABASE_URL hoặc chuỗi lạ → không tách làn được, trả nguyên", () => {
    expect(laneDatabaseUrl(3, {})).toBeUndefined();
    expect(laneDatabaseUrl(3, { DATABASE_URL: "file:./dev.db" })).toBe("file:./dev.db");
  });
});

// ───────── Làn của sản phẩm (lát S2, docs/NHIEU-SAN-PHAM-CHAN-LAY-THIET-KE.md) ─────────

describe("làn kết nối của sản phẩm", () => {
  it("cỡ làn đọc từ biến của sản phẩm; trống / 0 / ngoài khoảng / không nguyên = không tách làn", () => {
    for (const off of [undefined, "", "0", "-1", "2.5", "abc", String(MAX_LANE_POOL + 1)]) {
      expect(productPoolSize("PACKING_DB_POOL", { PACKING_DB_POOL: off })).toBe(0);
    }
    expect(productPoolSize("PACKING_DB_POOL", { PACKING_DB_POOL: "2" })).toBe(2);
    // Biến của làn khác không bật làn này.
    expect(productPoolSize("PACKING_DB_POOL", { INGEST_DB_POOL: "3" })).toBe(0);
  });

  it("làn sản phẩm đè cả hạn chờ của bể: hết chỗ thì báo sớm", () => {
    const out = new URL(laneDatabaseUrl(2, { DATABASE_URL: `${BASE}&pool_timeout=30` }, 3)!);
    expect(out.searchParams.getAll("connection_limit")).toEqual(["2"]);
    expect(out.searchParams.getAll("pool_timeout")).toEqual(["3"]);
    // Không truyền hạn chờ thì giữ như bể chính (làn webhook).
    expect(new URL(laneDatabaseUrl(3, { DATABASE_URL: BASE })!).searchParams.get("pool_timeout")).toBe("30");
  });
});

describe("giới hạn thời gian câu lệnh trên làn sản phẩm (lát S4)", () => {
  it("đọc từ biến của sản phẩm: 100–600.000 ms; trống / ngoài khoảng / không nguyên = không đặt", () => {
    for (const off of [undefined, "", "0", "99", "600001", "5.5", "abc"]) {
      expect(productStatementTimeoutMs("PACKING_STATEMENT_TIMEOUT_MS", { PACKING_STATEMENT_TIMEOUT_MS: off })).toBe(0);
    }
    expect(productStatementTimeoutMs("PACKING_STATEMENT_TIMEOUT_MS", { PACKING_STATEMENT_TIMEOUT_MS: "5000" })).toBe(5000);
  });

  it("đi qua tham số options của chuỗi kết nối; không đặt thì chuỗi không có options", () => {
    const out = new URL(laneDatabaseUrl(2, { DATABASE_URL: BASE }, 3, 5000)!);
    expect(out.searchParams.get("options")).toBe("-c statement_timeout=5000");
    expect(new URL(laneDatabaseUrl(2, { DATABASE_URL: BASE }, 3)!).searchParams.has("options")).toBe(false);
    expect(new URL(laneDatabaseUrl(2, { DATABASE_URL: BASE }, 3, 0)!).searchParams.has("options")).toBe(false);
  });

  it("giữ options có sẵn trong chuỗi, nối thêm của làn", () => {
    const out = new URL(laneDatabaseUrl(2, { DATABASE_URL: `${BASE}&options=-c%20search_path%3Dpublic` }, 3, 5000)!);
    expect(out.searchParams.get("options")).toBe("-c search_path=public -c statement_timeout=5000");
  });
});


describe("làn nhẹ (tầng C, docs/GIAM-TAI-DOC-DATABASE-THIET-KE.md)", () => {
  it("LIGHT_DB_POOL: không đặt / sai / ngoài khoảng = tắt làn", () => {
    expect(lightPoolSize({})).toBe(0);
    for (const v of ["", "0", "-1", "2.5", "abc", String(MAX_LANE_POOL + 1)]) expect(lightPoolSize({ LIGHT_DB_POOL: v }), v).toBe(0);
    expect(lightPoolSize({ LIGHT_DB_POOL: "2" })).toBe(2);
    expect(lightPoolSize({ LIGHT_DB_POOL: String(MAX_LANE_POOL) })).toBe(MAX_LANE_POOL);
  });

  it("giới hạn mỗi câu: mặc định 5 giây; '0' = không đặt (đường lui); sai thì về mặc định", () => {
    expect(lightStatementTimeoutMs({})).toBe(LIGHT_STATEMENT_TIMEOUT_MS);
    expect(lightStatementTimeoutMs({ LIGHT_DB_STATEMENT_TIMEOUT_MS: "0" })).toBe(0);
    expect(lightStatementTimeoutMs({ LIGHT_DB_STATEMENT_TIMEOUT_MS: "2000" })).toBe(2000);
    for (const v of ["", "50", "abc", "999999", "1.5"]) expect(lightStatementTimeoutMs({ LIGHT_DB_STATEMENT_TIMEOUT_MS: v }), v).toBe(LIGHT_STATEMENT_TIMEOUT_MS);
  });

  it("chuỗi kết nối của làn: bể 2, chờ 3 giây, câu bị cắt sau 5 giây; đặt 0 thì không gửi `options`", () => {
    const env = { DATABASE_URL: `${BASE}&connection_limit=5` };
    const on = new URL(laneDatabaseUrl(2, env, LIGHT_POOL_TIMEOUT_SEC, lightStatementTimeoutMs(env))!);
    expect(on.searchParams.get("connection_limit")).toBe("2");
    expect(on.searchParams.get("pool_timeout")).toBe(String(LIGHT_POOL_TIMEOUT_SEC));
    expect(on.searchParams.get("options")).toBe(`-c statement_timeout=${LIGHT_STATEMENT_TIMEOUT_MS}`);
    const off = new URL(laneDatabaseUrl(2, env, LIGHT_POOL_TIMEOUT_SEC, lightStatementTimeoutMs({ LIGHT_DB_STATEMENT_TIMEOUT_MS: "0" }))!);
    expect(off.searchParams.has("options")).toBe(false);
  });
});

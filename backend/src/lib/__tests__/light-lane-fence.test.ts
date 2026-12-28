// ============================================================
// HÀNG RÀO CỦA LÀN NHẸ (lib/light-lane.ts) — đọc thẳng mã nguồn.
//
// Làn nhẹ nằm trên đường của MỌI request. Ba cách làm hỏng nó mà test thường không bắt được:
//   1. Ai đó nhập thẳng bể của làn (lib/prisma-light.ts) và chạy câu ngoài `onLightLane` → mất đường rơi về bể chính.
//   2. Việc truyền vào `onLightLane` có GHI → khi làn bận nó bị chạy hai lần.
//   3. Việc truyền vào tự gọi `prisma.` thay vì `db` được trao → câu đó vẫn ở bể chính, làn thành vô dụng mà không ai biết.
// Và một cách âm thầm bỏ làn: sửa chốt đăng nhập về lại `prisma.user.findUnique`.
// ============================================================
import { readFileSync, readdirSync, statSync } from "fs";
import { join, relative, sep } from "path";
import { describe, expect, it } from "vitest";

const SRC = join(__dirname, "..", "..");

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name === "__tests__" || name === "node_modules") continue;
      sourceFiles(full, out);
    } else if (name.endsWith(".ts") && !name.endsWith(".d.ts")) out.push(full);
  }
  return out;
}

const rel = (f: string) => relative(SRC, f).split(sep).join("/");
const files = sourceFiles(SRC).map((f) => ({ path: rel(f), text: readFileSync(f, "utf8") }));

/** Phần thân của từng lời gọi `onLightLane(...)` trong một tệp (từ dấu "(" tới dấu ")" khớp với nó). */
function laneCalls(text: string): string[] {
  const out: string[] = [];
  const re = /onLightLane\s*(?:<[^>(]*>)?\(/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    let depth = 0;
    let i = m.index + m[0].length - 1;
    const start = i;
    for (; i < text.length; i++) {
      if (text[i] === "(") depth++;
      else if (text[i] === ")" && --depth === 0) break;
    }
    out.push(text.slice(start, i + 1));
  }
  return out;
}

describe("hàng rào làn nhẹ", () => {
  it("chỉ lib/light-lane.ts được nhập bể của làn (lib/prisma-light)", () => {
    const importers = files.filter((f) => /from\s+["'][^"']*prisma-light["']/.test(f.text)).map((f) => f.path);
    expect(importers).toEqual(["lib/light-lane.ts"]);
  });

  const users = files.filter((f) => f.path !== "lib/light-lane.ts" && /onLightLane\s*(?:<[^>(]*>)?\(/.test(f.text));

  it("các nơi dùng làn đúng là danh sách đã rà (thêm nơi mới = sửa test này, tức là đã đọc ba luật ở đầu lib/light-lane.ts)", () => {
    expect(users.map((f) => f.path).sort()).toEqual([
      "middleware/auth.ts",
      "routes/auth.ts",
      "routes/channels.ts",
      "routes/support.ts",
      "services/notifications.ts",
      "services/pack-video/consent.ts",
      "services/pack-video/subject.ts",
      "services/runtime-switch-store.ts",
    ]);
  });

  it("việc truyền vào làn chỉ ĐỌC và chỉ dùng `db` được trao", () => {
    // Lệnh ghi của Prisma, câu thô có chữ ghi, và tác dụng phụ ngoài database (trả lời request, đổi `req`, bắn thông báo).
    const WRITES =
      /\.(create|createMany|createManyAndReturn|update|updateMany|updateManyAndReturn|upsert|delete|deleteMany)\s*\(|\$executeRaw|\$transaction|\b(INSERT|UPDATE|DELETE)\b|\bres\s*\.|\breq\.\w+\s*=[^=]|\bnotify\s*\(/;
    for (const f of users) {
      const calls = laneCalls(f.text);
      expect(calls.length, f.path).toBeGreaterThan(0);
      for (const body of calls) {
        expect(WRITES.test(body), `${f.path}: việc trong onLightLane có lệnh GHI\n${body.slice(0, 300)}`).toBe(false);
        expect(/\bprisma\s*\./.test(body), `${f.path}: việc trong onLightLane gọi thẳng \`prisma.\` thay vì \`db\`\n${body.slice(0, 300)}`).toBe(false);
        expect(/\(\s*db\s*\)\s*=>|async\s*\(\s*db\s*\)\s*=>/.test(body), `${f.path}: việc trong onLightLane phải nhận tham số tên \`db\`\n${body.slice(0, 200)}`).toBe(true);
      }
    }
  });

  it("hàm phụ được gọi TRONG việc của làn luôn nhận `db` của làn (quên truyền là nó âm thầm chạy trên bể chính)", () => {
    // Ba hàm phụ có tham số `db` mặc định = bể chính. Mọi lời gọi chúng nằm trong thân một `onLightLane(...)` phải truyền `db`.
    const helpers: Record<string, string> = {
      "routes/auth.ts": "isPlatformWorkspace",
      "routes/support.ts": "countUnread",
      "services/notifications.ts": "readScopeOf",
      "services/runtime-switch-store.ts": "read",
    };
    for (const [path, helper] of Object.entries(helpers)) {
      const text = files.find((f) => f.path === path)!.text;
      const inLane = laneCalls(text).flatMap((body) => [...body.matchAll(new RegExp(`\\b${helper}\\(([^()]*)\\)`, "g"))].map((m) => m[1]));
      expect(inLane.length, `${path}: không thấy ${helper}(…) trong việc của làn`).toBeGreaterThan(0);
      for (const args of inLane) expect(/\bdb\s*$/.test(args.trim()), `${path}: ${helper}(${args}) trong làn không truyền \`db\``).toBe(true);
    }
  });

  it("chốt đăng nhập không còn câu ĐỌC nào chạy thẳng trên bể chính", () => {
    const auth = files.find((f) => f.path === "middleware/auth.ts")!.text;
    const direct = [...auth.matchAll(/\bprisma\s*\.\s*(\w+)\s*\.\s*(\w+)/g)].map((m) => `${m[1]}.${m[2]}`);
    // Câu duy nhất được ở lại bể chính: ghi dấu chân hoạt động (6 giờ một lần, không await).
    expect(direct).toEqual(["user.update"]);
    expect(laneCalls(auth).length).toBe(4);
  });
});

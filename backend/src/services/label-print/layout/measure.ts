// ============================================================
// ĐO CHỮ — bộ dàn trang không biết phông; nơi gọi đưa vào một `TextMeasurer`
// (máy chủ: phông Roboto qua pdf-lib; test: bộ đo giả đều chữ).
// ============================================================

export interface TextMeasurer {
  width(text: string, size: number, bold: boolean): number;
  /** Phông có ký tự này không (emoji, chữ Hán… không có → bỏ, để không ra ô vuông trên tem). */
  has(codePoint: number, bold: boolean): boolean;
}

/** Gộp khoảng trắng, bỏ ký tự phông không có. */
export function printable(m: TextMeasurer, text: string, bold: boolean): string {
  return [...text.replace(/\s+/g, " ")]
    .filter((ch) => m.has(ch.codePointAt(0)!, bold))
    .join("")
    .replace(/ {2,}/g, " ")
    // Bỏ ký tự lạ xong hay còn khoảng trắng mồ côi trước dấu câu ("Đen 黑色, L" → "Đen, L").
    .replace(/ +([,.;:)\]])/g, "$1")
    .replace(/([(\[]) +/g, "$1")
    .trim();
}

/** Cắt đuôi cho vừa `maxWidth`, thêm "…". */
export function truncateEnd(m: TextMeasurer, text: string, size: number, bold: boolean, maxWidth: number): string {
  if (maxWidth <= 0) return "";
  if (m.width(text, size, bold) <= maxWidth) return text;
  const chars = [...text];
  while (chars.length > 1 && m.width(`${chars.join("").trimEnd()}…`, size, bold) > maxWidth) chars.pop();
  const out = `${chars.join("").trimEnd()}…`;
  return m.width(out, size, bold) <= maxWidth ? out : "";
}

/** Cắt ĐẦU cho vừa `maxWidth`, thêm "…" phía trước (giữ đoạn cuối). */
export function truncateStart(m: TextMeasurer, text: string, size: number, bold: boolean, maxWidth: number): string {
  if (maxWidth <= 0) return "";
  if (m.width(text, size, bold) <= maxWidth) return text;
  const chars = [...text];
  while (chars.length > 1 && m.width(`…${chars.join("").trimStart()}`, size, bold) > maxWidth) chars.shift();
  const out = `…${chars.join("").trimStart()}`;
  return m.width(out, size, bold) <= maxWidth ? out : "";
}

/**
 * Xuống dòng theo từ; từ dài hơn cả dòng thì cắt theo ký tự. Quá `maxLines` → dòng cuối kết
 * bằng "…" và `truncated = true`. `maxWidthOf(i)` = bề rộng dòng thứ i (dòng đầu thường hẹp
 * hơn vì có nhãn đứng trước).
 */
export function wrapText(
  m: TextMeasurer,
  text: string,
  size: number,
  bold: boolean,
  maxWidthOf: (line: number) => number,
  maxLines: number
): { lines: string[]; truncated: boolean } {
  const lines: string[] = [];
  if (maxLines <= 0) return { lines, truncated: text.length > 0 };
  const words = text.split(" ").filter(Boolean);
  let cur = "";
  let i = 0;
  while (i < words.length) {
    const maxW = maxWidthOf(lines.length);
    const word = words[i];
    const cand = cur ? `${cur} ${word}` : word;
    if (m.width(cand, size, bold) <= maxW) {
      cur = cand;
      i++;
      continue;
    }
    if (cur) {
      lines.push(cur);
      cur = "";
    } else {
      const chars = [...word];
      let take = chars.length;
      while (take > 1 && m.width(chars.slice(0, take).join(""), size, bold) > maxW) take--;
      // Mã dài ("BO-THE-THAO-NAM-XL") ngắt SAU dấu nối gần nhất, miễn dòng không hụt quá nửa — đọc được từng cụm.
      if (take < chars.length) {
        for (let k = take; k > take / 2; k--) {
          if ("-_/".includes(chars[k - 1])) {
            take = k;
            break;
          }
        }
      }
      lines.push(chars.slice(0, take).join(""));
      const rest = chars.slice(take).join("");
      if (rest) words[i] = rest;
      else i++;
    }
    if (lines.length === maxLines) {
      const rest = [cur, ...words.slice(i)].filter(Boolean).join(" ");
      if (!rest) return { lines, truncated: false };
      const last = maxLines - 1;
      const cut = truncateEnd(m, `${lines[last]} ${rest}`, size, bold, maxWidthOf(last));
      lines[last] = cut.endsWith("…") ? cut : `${cut}…`;
      return { lines, truncated: true };
    }
  }
  if (cur) lines.push(cur);
  return { lines, truncated: false };
}

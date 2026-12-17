// Shared by the web app and standalone Node.js seed scripts.
export const CNY_FEN_PER_CREDIT_UNIT = 800;
export const MICROS_PER_CREDIT_UNIT = 1_000_000;
export const MICROS_PER_YUAN = MICROS_PER_CREDIT_UNIT * 100 / CNY_FEN_PER_CREDIT_UNIT;

export function perMillionToMicrosPerThousand(value) {
  const milliYuan = value * 1000;
  const rounded = Math.round(milliYuan);
  if (!Number.isFinite(value) || value < 0 || !Number.isSafeInteger(rounded) ||
      Math.abs(milliYuan - rounded) > Math.max(1, milliYuan) * Number.EPSILON * 4) {
    throw new Error("价格精度必须为 0.001 元/百万 token");
  }
  const micros = Math.round(rounded * MICROS_PER_YUAN / 1_000_000);
  if (value > 0 && micros === 0) throw new Error("价格精度不足，正价不能舍入为零");
  return micros;
}

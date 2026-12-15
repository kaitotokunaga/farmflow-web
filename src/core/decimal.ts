// 責務: 十進値 Decimal。Web 版のみ（C# の decimal の代わり。設計書 §5.1）。bigint の整数と小数点以下の桁数の組で持ち、足し算・掛け算は誤差なし
export class Decimal {
  // 値 = units × 10^-scale
  private constructor(
    readonly units: bigint,
    readonly scale: number,
  ) {}

  static readonly ZERO = new Decimal(0n, 0);
  static readonly ONE = new Decimal(1n, 0);

  static parse(text: string): Decimal {
    if (!/^[+-]?\d+(\.\d+)?$/.test(text)) throw new RangeError(`十進値として読めません: "${text}"`);
    const [int, frac = ""] = text.replace(/^\+/, "").split(".");
    return new Decimal(BigInt(int + frac), frac.length);
  }

  static fromInt(value: number): Decimal {
    if (!Number.isSafeInteger(value)) throw new RangeError(`安全な整数ではありません: ${value}`);
    return new Decimal(BigInt(value), 0);
  }

  add(o: Decimal): Decimal {
    const scale = Math.max(this.scale, o.scale);
    return new Decimal(this.at(scale) + o.at(scale), scale);
  }

  sub(o: Decimal): Decimal {
    return this.add(o.neg());
  }

  mul(o: Decimal): Decimal {
    return new Decimal(this.units * o.units, this.scale + o.scale);
  }

  neg(): Decimal {
    return new Decimal(-this.units, this.scale);
  }

  abs(): Decimal {
    return this.units < 0n ? this.neg() : this;
  }

  compare(o: Decimal): -1 | 0 | 1 {
    const scale = Math.max(this.scale, o.scale);
    const a = this.at(scale);
    const b = o.at(scale);
    return a < b ? -1 : a > b ? 1 : 0;
  }

  eq(o: Decimal): boolean {
    return this.compare(o) === 0;
  }

  isZero(): boolean {
    return this.units === 0n;
  }

  sign(): -1 | 0 | 1 {
    return this.units < 0n ? -1 : this.units > 0n ? 1 : 0;
  }

  /** 値が同じなら同じ文字列（10 と 10.00 は同じ。末尾の 0 を落とし "-0" なし）。Map のキー・重複除去用（C# の decimal 等価）。 */
  toKey(): string {
    const s = this.toString();
    const t = s.includes(".") ? s.replace(/\.?0+$/, "") : s;
    return t === "-0" ? "0" : t;
  }

  /** `<`・`>`・`+ ""` での誤用を実行時に止める。大小は compare()/eq()、キーは toKey() を使う。 */
  valueOf(): never {
    throw new TypeError(
      "Decimal は演算子で比較・連結できません。大小は compare()/eq()、キーは toKey() を使ってください",
    );
  }

  toString(): string {
    const digits = (this.units < 0n ? -this.units : this.units).toString().padStart(this.scale + 1, "0");
    const cut = digits.length - this.scale;
    const body = this.scale === 0 ? digits : `${digits.slice(0, cut)}.${digits.slice(cut)}`;
    return this.units < 0n ? `-${body}` : body;
  }

  // C# の "0.###" 相当: 0 から遠い方へ丸め、末尾の 0 と小数点を落とす（桁区切りなし）
  formatMaxFraction(maxFractionDigits: number): string {
    if (this.scale <= maxFractionDigits) return this.trimmed();
    const div = 10n ** BigInt(this.scale - maxFractionDigits);
    const abs = this.units < 0n ? -this.units : this.units;
    let q = abs / div;
    if ((abs % div) * 2n >= div) q += 1n;
    return new Decimal(this.units < 0n ? -q : q, maxFractionDigits).trimmed();
  }

  private trimmed(): string {
    const s = this.toString();
    return s.includes(".") ? s.replace(/\.?0+$/, "") : s;
  }

  private at(scale: number): bigint {
    return this.units * 10n ** BigInt(scale - this.scale);
  }
}

const group3 = (int: string): string => int.replace(/\B(?=(\d{3})+(?!\d))/g, ",");

/** .NET の `decimal.ToString("N0")`（ja-JP）。0 から遠い方へ整数に丸め、3 桁ごとに `,`。丸めて 0 になれば "0"（"-0" にしない） */
export function formatN0(value: Decimal): string {
  const s = value.formatMaxFraction(0);
  return s.startsWith("-") ? `-${group3(s.slice(1))}` : group3(s);
}

/** .NET の `decimal.ToString("N1")`（ja-JP）。小数 1 桁、丸めて 0 になれば "0.0" */
export function formatN1(value: Decimal): string {
  const [int, frac = ""] = value.formatMaxFraction(1).split(".");
  const neg = int.startsWith("-");
  return `${neg ? "-" : ""}${group3(neg ? int.slice(1) : int)}.${frac.padEnd(1, "0")}`;
}

/** 円の整数を `{N0} 円` にする（負は `-1,500 円`）。画面に出す円の書き方はこれ */
export const formatYen = (n: number): string => `${formatN0(Decimal.fromInt(n))} 円`;

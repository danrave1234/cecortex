// Deliberately narrow. Never evaluate a fragment of a business instruction or guess a currency.
export function arithmeticAnswer(message: string): string | null {
  const match =
    /^(?:(?:what(?:'s| is)|calculate|compute|magkano ang|ilan ang)\s+)?(-?\d{1,12}(?:\.\d{1,6})?)\s*(\+|-|×|\*|÷|\/|times|plus|minus|divided by|% of)\s*(-?\d{1,12}(?:\.\d{1,6})?)[?=]?$/i.exec(
      message.trim(),
    );
  if (!match) return null;
  const scale = 1000000n;
  function fixed(value: string) {
    const [whole, fraction = ""] = value.replace(/^-/, "").split(".");
    return BigInt(whole + fraction.padEnd(6, "0")) * (value.startsWith("-") ? -1n : 1n);
  }
  const left = fixed(match[1]!),
    right = fixed(match[3]!);
  let numerator: bigint;
  let denominator = scale;
  switch (match[2]!.toLowerCase()) {
    case "+":
    case "plus":
      numerator = left + right;
      break;
    case "-":
    case "minus":
      numerator = left - right;
      break;
    case "÷":
    case "/":
    case "divided by":
      if (right === 0n) return "I can’t divide by zero.";
      numerator = left;
      denominator = right;
      break;
    default:
      numerator = left * right;
      denominator = scale * scale * (match[2]!.toLowerCase() === "% of" ? 100n : 1n);
  }
  const negative = numerator < 0n !== denominator < 0n;
  const n = numerator < 0n ? -numerator : numerator;
  const d = denominator < 0n ? -denominator : denominator;
  const rounded = (n * scale + d / 2n) / d;
  const fraction = (rounded % scale).toString().padStart(6, "0").replace(/0+$/, "");
  return (
    ((n * scale) % d === 0n ? "" : "Approximately ") +
    (negative && rounded ? "-" : "") +
    (rounded / scale).toString() +
    (fraction ? "." + fraction : "")
  );
}

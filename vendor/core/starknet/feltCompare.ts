

export const feltValue = (value: unknown): bigint | undefined => {
  if (typeof value === 'bigint') {
    return value;
  }
  if (typeof value === 'number') {
    // `BigInt(1.5)`, `BigInt(NaN)` and `BigInt(Infinity)` throw; an unreadable number is absent.
    return Number.isSafeInteger(value) ? BigInt(value) : undefined;
  }
  if (typeof value !== 'string' || value.trim() === '') {
    return undefined;
  }
  try {
    return BigInt(value.trim());
  } catch {
    return undefined;
  }
};

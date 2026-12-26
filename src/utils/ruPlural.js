export function ruPlural(count, one, few, many) {
  const n = Math.abs(Number(count) || 0);
  const n100 = n % 100;
  const n10 = n % 10;
  if (n100 >= 11 && n100 <= 14) return many;
  if (n10 === 1) return one;
  if (n10 >= 2 && n10 <= 4) return few;
  return many;
}

export function ruCount(count, one, few, many) {
  const n = Number(count) || 0;
  return `${n} ${ruPlural(n, one, few, many)}`;
}

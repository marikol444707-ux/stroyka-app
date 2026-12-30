// The v1 journal stores quantities in the original estimate unit.
export const acceptanceQuantity = number => Math.round(number * 1e6) / 1e6;

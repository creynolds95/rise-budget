export const DEFAULT_NAME: string;
export function readBrand(env: Record<string, string | undefined>): {
  active: boolean;
  name: string;
  initial: string;
};
export function buildBrandedPublic(brand: { initial: string }): string;

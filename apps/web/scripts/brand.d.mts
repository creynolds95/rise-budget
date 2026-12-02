export const DEFAULT_NAME: string;
export function readBrand(env: Record<string, string | undefined>): {
  active: boolean;
  name: string;
  initial: string;
  est: string;
};
export function buildBrandedPublic(brand: {
  initial: string;
  name: string;
  est: string;
  active: boolean;
}): string;
export function glyphPath(initial: string): string;
export function startupLinks(): string;

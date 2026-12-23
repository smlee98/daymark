import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// Custom type sizes must not be merged as text colors.
const twMerge = extendTailwindMerge({
  extend: { classGroups: { "font-size": [{ text: ["t3", "t4", "t5", "t6", "t7", "st10", "st11"] }] } },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

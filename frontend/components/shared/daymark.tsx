import styles from "@/components/shared/daymark.module.css";

function DaymarkSymbol({ className }: { className: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 64 64" className={`shrink-0 text-daymark ${className}`}>
      <path fill="currentColor" d="M4 18Q4 10 10 8.5V14a6 6 0 0 0 12 0V8h6v6a6 6 0 0 0 12 0V8.7A26 26 0 0 1 34 60H14Q4 60 4 50Z" />
      <g fill="none" strokeLinecap="round">
        <path stroke="currentColor" strokeWidth="6" d="M16 5v9M34 5v9" />
        <g stroke="white" strokeWidth="7">
          <path className={styles.left} d="M24 31v8" />
          <path className={styles.right} d="M40 31v8" />
          <path className={styles.check} strokeWidth="5.5" strokeLinejoin="round" d="m34 36 4 4 9-10" />
        </g>
      </g>
    </svg>
  );
}

export function Daymark({ variant = "sidebar" }: { variant?: "sidebar" | "symbol" | "welcome" }) {
  const large = variant === "welcome";
  return (
    <span className={`${styles.welcome} inline-flex w-fit shrink-0 items-center font-bold tracking-[-0.045em] text-foreground ${
      large ? "gap-2 text-2xl md:text-3xl" : "gap-1.5 text-xl"
    }`}>
      <DaymarkSymbol className={large ? "size-9 md:size-12" : "size-7"} />
      {variant !== "symbol" && "Daymark"}
    </span>
  );
}

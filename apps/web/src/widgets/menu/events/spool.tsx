import { useId } from "react";
import type { Medal } from "~/entities/event";

/** How far the thread bulges past the core: the better the medal, the fuller the spool. */
const WOUND: Record<Medal, number> = { gold: 10, silver: 6.5, bronze: 3 };
const THREADS: Record<Medal, { base: string; light: string }> = {
  gold: { base: "#e0a92a", light: "#ffe08a" },
  silver: { base: "#a9b8c0", light: "#f2f6f7" },
  bronze: { base: "#b46a3c", light: "#eab08a" },
};

/** The game's medal: a spool of gold, silver or bronze thread; a bare one when nothing has been won. */
export function Spool({ medal, className }: { medal: Medal | null; className?: string }) {
  const clip = useId();
  const wound = medal ? WOUND[medal] : 0;
  const thread = `M${15 - wound} 13Q${13.5 - wound} 24 ${15 - wound} 35H${25 + wound}Q${26.5 + wound} 24 ${25 + wound} 13Z`;
  return (
    <svg className={className} viewBox="0 0 40 48" aria-hidden="true">
      <path d="M15 10H25V38H15Z" fill="#6f8794" />
      {medal && (
        <>
          <clipPath id={clip}>
            <path d={thread} />
          </clipPath>
          <path d={thread} fill={THREADS[medal].base} />
          <path
            clipPath={`url(#${clip})`}
            d="M0 17L40 13M0 21L40 17M0 25L40 21M0 29L40 25M0 33L40 29M0 37L40 33"
            stroke={THREADS[medal].light}
            strokeWidth="1.5"
          />
        </>
      )}
      <path
        d="M5 4H35L32 12H8ZM8 36H32L35 44H5Z"
        fill={medal ? "#d9c3a0" : "none"}
        stroke={medal ? "none" : "#6f8794"}
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
    </svg>
  );
}

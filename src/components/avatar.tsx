import { initialsOf } from "@/modules/collaboration/live-protocol";

/** A person's photo, or their initials on a neutral circle. Decorative: the name is always beside it. */
export function Avatar({ name, photo, size = 32 }: { name: string; photo?: string | null; size?: number }) {
  const style = { width: size, height: size, fontSize: Math.round(size * 0.4) };
  if (photo) {
    // eslint-disable-next-line @next/next/no-img-element -- an authorized download, not a static image
    return <img src={photo} alt="" width={size} height={size} style={style} className="shrink-0 rounded-full object-cover" />;
  }
  // Drawn by CSS, so the initials never become part of a button's or link's name.
  return (
    <span
      aria-hidden
      style={style}
      data-initials={initialsOf(name)}
      className="inline-flex shrink-0 items-center justify-center rounded-full bg-accent-soft font-semibold text-accent after:content-[attr(data-initials)]"
    />
  );
}

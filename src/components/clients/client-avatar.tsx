import Image from "next/image";
import { initials } from "@/lib/format";
import { cn } from "@/components/ui/cn";

/** Client profile picture / logo, or the company initials when none is uploaded. */
export function ClientAvatar({ id, name, version, size = 56, className }: { id: string; name: string; version: number | null; size?: number; className?: string }) {
  const box = cn("shrink-0 overflow-hidden rounded-xl border border-border bg-surface-2", className);
  if (version === null)
    return (
      <div className={cn(box, "flex items-center justify-center font-semibold text-muted")} style={{ width: size, height: size, fontSize: size * 0.32 }} aria-hidden="true">
        {initials(name)}
      </div>
    );
  return (
    <div className={box} style={{ width: size, height: size }}>
      {/* Served by an authenticated route, so Next's image optimiser is bypassed. */}
      <Image src={`/api/clients/${id}/logo?v=${version}`} alt={`${name} logo`} width={size} height={size} unoptimized className="h-full w-full object-cover" />
    </div>
  );
}

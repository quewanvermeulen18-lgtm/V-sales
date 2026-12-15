"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { uploadClientLogoAction, removeClientLogoAction } from "@/server/actions/clients";
import type { FormState } from "@/lib/forms";
import { Button } from "@/components/ui/button";

export function LogoUpload({ clientId, name, current }: { clientId: string; name: string; current: string | null }) {
  const [up, upload, uploading] = useActionState<FormState, FormData>(uploadClientLogoAction, {});
  const [rm, remove, removing] = useActionState<FormState, FormData>(removeClientLogoAction, {});
  // A local preview only applies until the saved picture changes (after a successful upload).
  const [preview, setPreview] = useState<{ url: string; base: string | null } | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview.url); }, [preview]);
  useEffect(() => {
    if (up.ok) formRef.current?.reset();
  }, [up]);

  const shown = preview && preview.base === current ? preview.url : current;
  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
      <div className="flex h-28 w-28 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-border bg-surface-2 text-xs text-subtle">
        {/* eslint-disable-next-line @next/next/no-img-element -- local preview / authenticated route */}
        {shown ? <img src={shown} alt={`${name} picture`} className="h-full w-full object-cover" /> : "No picture"}
      </div>
      <div className="flex-1 space-y-2">
        <form ref={formRef} action={upload} className="flex flex-wrap items-center gap-2">
          <input type="hidden" name="clientId" value={clientId} />
          <input
            name="logo"
            type="file"
            accept="image/png,image/jpeg,image/webp"
            aria-label="Choose picture"
            className="max-w-full text-xs text-muted file:mr-3 file:rounded-md file:border file:border-border-strong file:bg-surface-2 file:px-3 file:py-1.5 file:text-xs file:text-fg"
            onChange={(e) => {
              const f = e.target.files?.[0];
              setPreview(f ? { url: URL.createObjectURL(f), base: current } : null);
            }}
          />
          <Button type="submit" size="sm" disabled={uploading}>{uploading ? "Uploading…" : "Upload"}</Button>
        </form>
        <p className="text-[11px] text-subtle">PNG, JPEG or WebP, up to 1 MB. A square image looks best.</p>
        {up.fieldErrors?.logo && <p className="text-xs text-danger">{up.fieldErrors.logo}</p>}
        {(up.error || rm.error) && <p role="alert" className="text-xs text-danger">{up.error || rm.error}</p>}
        {up.ok && <p role="status" className="text-xs text-success">{up.message}</p>}
        {rm.ok && !up.ok && <p role="status" className="text-xs text-success">{rm.message}</p>}
        {current && (
          <form action={remove}>
            <input type="hidden" name="clientId" value={clientId} />
            <button type="submit" disabled={removing} className="text-xs text-muted underline-offset-2 hover:text-danger hover:underline">{removing ? "Removing…" : "Remove picture"}</button>
          </form>
        )}
      </div>
    </div>
  );
}

import Link from "next/link";

export default function NotFound() {
  return (
    <div className="flex flex-col items-center justify-center py-24 text-center">
      <div className="text-sm font-semibold text-accent">404</div>
      <h1 className="mt-2 text-xl font-semibold">Page not found</h1>
      <p className="mt-1 text-sm text-muted">It doesn&apos;t exist, or your role doesn&apos;t have access to it.</p>
      <Link href="/" className="mt-6 text-sm text-accent hover:underline">Back to the Command Center</Link>
    </div>
  );
}

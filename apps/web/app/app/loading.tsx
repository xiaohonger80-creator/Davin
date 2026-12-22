export default function Loading() {
  return (
    <div className="mx-auto max-w-5xl space-y-4 p-6" aria-busy="true">
      <div className="skeleton h-8 w-48" />
      <div className="skeleton h-24 w-full" />
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="skeleton h-40" />
        <div className="skeleton h-40" />
        <div className="skeleton h-40" />
      </div>
    </div>
  );
}

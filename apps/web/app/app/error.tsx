"use client";

export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="mx-auto max-w-xl space-y-3 p-10 text-center" role="alert">
      <h2 className="text-xl font-bold">មានបញ្ហាកើតឡើង · Something went wrong</h2>
      <p className="text-sm text-muted">{error.message}</p>
      <button className="btn btn-primary" onClick={reset}>ព្យាយាមម្ដងទៀត · Try again</button>
    </div>
  );
}

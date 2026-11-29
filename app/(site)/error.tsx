"use client";
export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="card" role="alert">
      <h1>Something went wrong</h1>
      <p>This page could not load. The last verified data is still kept, so nothing was lost.</p>
      <button className="btn" type="button" onClick={() => reset()}>Try again</button>
    </div>
  );
}

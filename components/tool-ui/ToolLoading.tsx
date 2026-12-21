export function ToolLoading() {
  return (
    <div className="card flex min-h-64 items-center justify-center p-6" aria-busy="true">
      <div className="bg-surface-2 h-40 w-full animate-pulse rounded-2xl" />
    </div>
  );
}

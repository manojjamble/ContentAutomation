export function PlaceholderPage({ title, milestone }: { title: string; milestone: string }) {
  return (
    <div>
      <h1 className="mb-2 text-2xl font-semibold">{title}</h1>
      <p className="text-slate-400">Arrives in {milestone}.</p>
    </div>
  );
}

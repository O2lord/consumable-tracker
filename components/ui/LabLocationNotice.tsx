// Shown instead of a catalog screen when the person is not working at a lab. Items and tests belong to labs, so the
// Item types and Test catalog screens only make sense at one: this asks them to pick a lab in the location selector.

export function LabLocationNotice({ title, what, labs }: { title: string; what: string; labs: readonly string[] }) {
  return (
    <div className="flex flex-col gap-6">
      <h1 className="sr-only">{title}</h1>
      <section className="flex flex-col items-center gap-2 rounded-xl border border-line bg-surface px-6 py-16 text-center">
        <p className="text-base font-semibold">Choose a lab location</p>
        <p className="max-w-md text-sm text-muted">
          The {what} belong to labs. Use the location selector at the top of the page to work at a lab
          {labs.length > 0 ? ` (${labs.join(", ")})` : ""}, and that lab&apos;s {what} will appear here.
        </p>
      </section>
    </div>
  );
}

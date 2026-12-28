import Link from "next/link";

// A column heading for a server-rendered table that sorts the whole list: a
// link, so the server sorts every page, not only the one on screen (no
// script, no timer). Clicking the active column reverses it; `-` is
// descending, the same convention as the client lists' SortableHead.
export function SortTh({
  label,
  column,
  sort,
  hrefFor,
  className,
}: {
  label: string;
  column: string;
  sort: string | undefined;
  hrefFor: (sort: string) => string;
  className?: string;
}) {
  const state =
    sort === column
      ? "ascending"
      : sort === `-${column}`
        ? "descending"
        : "none";
  return (
    <th className={className} aria-sort={state}>
      <Link
        href={hrefFor(state === "ascending" ? `-${column}` : column)}
        prefetch={false}
        className="inline-flex items-center gap-1 hover:underline"
      >
        {label}
        <span aria-hidden="true" className="w-3 text-xs">
          {state === "ascending" ? "▲" : state === "descending" ? "▼" : ""}
        </span>
      </Link>
    </th>
  );
}

// Sort an already-loaded list by one allow-listed column. Ties keep the
// list's own order (Array.sort is stable). Null/undefined sort last.
export function sortRows<T>(
  rows: T[],
  sort: string | undefined,
  keys: Record<string, (row: T) => string | number | null | undefined>,
): T[] {
  const col = sort?.replace(/^-/, "");
  const key = col ? keys[col] : undefined;
  if (!key) return rows;
  const dir = sort?.startsWith("-") ? -1 : 1;
  return [...rows].sort((a, b) => {
    const x = key(a);
    const y = key(b);
    if (x == null && y == null) return 0;
    if (x == null) return 1;
    if (y == null) return -1;
    if (typeof x === "number" && typeof y === "number") return (x - y) * dir;
    return String(x).localeCompare(String(y), "en") * dir;
  });
}

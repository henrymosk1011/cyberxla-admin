// What a list page remembers while you are signed in: the search, the sort,
// which groups are folded, and the order its rows were in. A record page uses
// that order for its Previous and Next buttons, so you can work down a list
// without going back to it.

export type ListView = { q: string; sort: string; folded: Record<string, boolean>; order: string[] };

const blank = (sort: string): ListView => ({ q: "", sort, folded: {}, order: [] });

export const leadsView = $state<ListView>(blank("recent"));
export const prospectsView = $state<ListView>(blank("recent"));

/** The records before and after this one in the list it was opened from. */
export function neighbors(view: ListView, id: string): { prev: string | null; next: string | null; at: number; of: number } {
  const i = view.order.indexOf(id);
  if (i < 0) return { prev: null, next: null, at: 0, of: 0 };
  return { prev: view.order[i - 1] ?? null, next: view.order[i + 1] ?? null, at: i + 1, of: view.order.length };
}

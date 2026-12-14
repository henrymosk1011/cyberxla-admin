// What a workspace (Leads, Prospects, Quotes and the rest) remembers while you are signed in: the
// search, the sort, the stage you were on, and the order its rows were in. A
// record uses that order for its Previous and Next buttons, so you can work
// down a stage without going back to the list.

export type ListView = { q: string; sort: string; stage: string; order: string[] };

const blank = (sort: string): ListView => ({ q: "", sort, stage: "", order: [] });

export const leadsView = $state<ListView>(blank("recent"));
export const prospectsView = $state<ListView>(blank("recent"));
export const quotesView = $state<ListView>(blank("recent"));
export const clientsView = $state<ListView>(blank("monthly"));
export const projectsView = $state<ListView>(blank("due"));
export const reportsView = $state<ListView>(blank("send"));

/** The records before and after this one in the list it is shown in. */
export function neighbors(view: ListView, id: string): { prev: string | null; next: string | null; at: number; of: number } {
  const i = view.order.indexOf(id);
  if (i < 0) return { prev: null, next: null, at: 0, of: 0 };
  return { prev: view.order[i - 1] ?? null, next: view.order[i + 1] ?? null, at: i + 1, of: view.order.length };
}

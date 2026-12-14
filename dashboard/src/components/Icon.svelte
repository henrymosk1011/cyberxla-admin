<script lang="ts" module>
  // The dashboard's small icon set: plain line drawings on a 24 unit grid,
  // drawn in the current text color. They are decoration; the words next to
  // them (or the button's label) carry the meaning.
  const PATHS = {
    close: "M6 6l12 12M18 6 6 18",
    plus: "M12 5v14M5 12h14",
    check: "M5 12.5l4.5 4.5L19 7.5",
    undo: "M4 5v5h5M4.6 10A8 8 0 1 1 6 16.5",
    "arrow-right": "M5 12h14M13 6l6 6-6 6",
    "arrow-left": "M19 12H5M11 6l-6 6 6 6",
    "arrow-up": "M12 19V5M6 11l6-6 6 6",
    "arrow-down": "M12 5v14M6 13l6 6 6-6",
    sort: "M8 9l4-4 4 4M8 15l4 4 4-4",
    menu: "M4 7h16M4 12h16M4 17h16",
    up: "M6 15l6-6 6 6",
    down: "M6 9l6 6 6-6",
    grip: "M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01",
    search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-3.5-3.5",
    right: "M9 6l6 6-6 6",
    left: "M15 6l-6 6 6 6",
    mail: "M4 6h16v12H4zM4 7l8 6 8-6",
    phone: "M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2",
    globe: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18",
    external: "M14 5h5v5M19 5l-8 8M11 7H6v11h11v-5",
    edit: "M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4",
    download: "M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19h14",
    refresh: "M20 5v5h-5M19.4 10A8 8 0 1 0 18 16.5",
    send: "M21 3 10 14M21 3l-7 18-4-7-7-4z",
    note: "M5 4h14v12l-4 4H5zM15 20v-4h4M8 9h8M8 13h5",
    bolt: "M13 3 5 14h6l-1 7 8-11h-6z",
  } as const;
  export type IconName = keyof typeof PATHS;
</script>

<script lang="ts">
  let { name, size = 16 }: { name: IconName; /** Width and height in pixels. */ size?: number } = $props();
</script>

<svg class="icon" viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" stroke-width={name === "grip" ? 3 : 2} stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={PATHS[name]} /></svg>

<style>
  .icon { display: inline-block; flex: none; vertical-align: -0.15em; }
</style>

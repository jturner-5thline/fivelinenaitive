/** Optional `tiles` filter for get_dashboard_tile_values. Pure, import-safe. */
/** Applies the optional `tiles` filter to computed periods; unknown keys are reported instead of silently dropped. */
export function selectTiles<P extends { tiles: Array<{ tile_key: string }> }>(periods: P[], tiles: string[] | undefined, dashboardId: string): { periods: P[] } | { error: string } {
  if (!tiles?.length) return { periods };
  const available = new Set(periods.flatMap((p) => p.tiles.map((t) => t.tile_key)));
  const unknown = tiles.filter((t) => !available.has(t));
  if (unknown.length) return { error: `Unknown tile key(s) for ${dashboardId}: ${unknown.join(", ")}. Valid keys: ${[...available].join(", ")}.` };
  const want = new Set(tiles);
  return { periods: periods.map((p) => ({ ...p, tiles: p.tiles.filter((t) => want.has(t.tile_key)) })) };
}

/** Generated ids under the test's control: two generators that put the same parts in opposite order. */
export const generated: { mode: "random" | "ascending" | "descending"; count: number } = { mode: "random", count: 0 };

type LocalIds = typeof import("@/lib/localIds");

export function controlledLocalIds(original: LocalIds): LocalIds {
  const createLocalId = (prefix: string) => {
    if (generated.mode === "random") return original.createLocalId(prefix);
    generated.count += 1;
    return `${prefix}-${String(generated.mode === "ascending" ? generated.count : 1_000_000_000 - generated.count).padStart(10, "0")}`;
  };
  // derivedLocalId calls createLocalId inside its own module, so it is written again here with the same expression.
  return { ...original, createLocalId, derivedLocalId: (sourceId, role) => createLocalId(`${original.localIdBase(sourceId)}-${role}`) };
}

export function withIds<T>(mode: "ascending" | "descending", work: () => T): T {
  const before = generated.mode;
  generated.mode = mode;
  generated.count = 0;
  try {
    return work();
  } finally {
    generated.mode = before;
  }
}

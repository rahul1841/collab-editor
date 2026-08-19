export type DiffLine = {
  type: "context" | "added" | "removed";
  text: string;
  beforeLine: number | null;
  afterLine: number | null;
};

export type DocumentDiff = {
  lines: DiffLine[];
  addedCount: number;
  removedCount: number;
  /** True when identical content was compared — nothing to show. */
  unchanged: boolean;
  /** Context lines hidden between the start of the file and the first change. */
  skippedBefore: number;
  /** Context lines hidden after the last change. */
  skippedAfter: number;
};

const CONTEXT_LINES = 3;

/**
 * Line-level diff of two document revisions.
 *
 * Every revision in this app is a single splice — one contiguous replacement
 * produced by `createTextPatch` — so a common prefix/suffix scan finds the exact
 * changed region in linear time. A full LCS would cost O(n·m) here for no extra
 * fidelity, and documents run to 100k characters.
 */
export function diffDocumentLines(before: string, after: string): DocumentDiff {
  if (before === after) {
    return {
      lines: [],
      addedCount: 0,
      removedCount: 0,
      unchanged: true,
      skippedBefore: 0,
      skippedAfter: 0,
    };
  }

  const beforeLines = before.split("\n");
  const afterLines = after.split("\n");

  let prefix = 0;

  while (
    prefix < beforeLines.length &&
    prefix < afterLines.length &&
    beforeLines[prefix] === afterLines[prefix]
  ) {
    prefix += 1;
  }

  let suffix = 0;

  while (
    suffix < beforeLines.length - prefix &&
    suffix < afterLines.length - prefix &&
    beforeLines[beforeLines.length - 1 - suffix] ===
      afterLines[afterLines.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const removed = beforeLines.slice(prefix, beforeLines.length - suffix);
  const added = afterLines.slice(prefix, afterLines.length - suffix);

  const contextStart = Math.max(0, prefix - CONTEXT_LINES);
  const leadingContext = beforeLines.slice(contextStart, prefix);
  const trailingLimit = Math.min(
    beforeLines.length,
    beforeLines.length - suffix + CONTEXT_LINES,
  );
  const trailingContext = beforeLines.slice(
    beforeLines.length - suffix,
    trailingLimit,
  );

  const lines: DiffLine[] = [];

  leadingContext.forEach((text, index) => {
    const lineNumber = contextStart + index;
    lines.push({
      type: "context",
      text,
      beforeLine: lineNumber + 1,
      afterLine: lineNumber + 1,
    });
  });

  removed.forEach((text, index) => {
    lines.push({
      type: "removed",
      text,
      beforeLine: prefix + index + 1,
      afterLine: null,
    });
  });

  added.forEach((text, index) => {
    lines.push({
      type: "added",
      text,
      beforeLine: null,
      afterLine: prefix + index + 1,
    });
  });

  trailingContext.forEach((text, index) => {
    const beforeLine = beforeLines.length - suffix + index;
    lines.push({
      type: "context",
      text,
      beforeLine: beforeLine + 1,
      afterLine: afterLines.length - suffix + index + 1,
    });
  });

  return {
    lines,
    addedCount: added.length,
    removedCount: removed.length,
    unchanged: false,
    skippedBefore: contextStart,
    skippedAfter: beforeLines.length - trailingLimit,
  };
}

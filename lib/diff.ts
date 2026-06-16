export type CompareGranularity = "word" | "char";

export type CompareOptions = {
  ignoreCase: boolean;
  ignoreWhitespace: boolean;
  trimLines: boolean;
  ignorePunctuation: boolean;
  sortLines: boolean;
  granularity: CompareGranularity;
};

export type DiffKind = "equal" | "add" | "delete" | "change";

export type Segment = {
  text: string;
  kind: "same" | "add" | "delete";
};

export type DiffRow = {
  id: string;
  kind: DiffKind;
  leftLine?: number;
  rightLine?: number;
  leftText: string;
  rightText: string;
  leftSegments: Segment[];
  rightSegments: Segment[];
};

export type DiffStats = {
  leftLines: number;
  rightLines: number;
  unchanged: number;
  added: number;
  deleted: number;
  changed: number;
  similarity: number;
};

export type DiffResult = {
  rows: DiffRow[];
  stats: DiffStats;
};

const punctuationPattern = /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/g;
const whitespacePattern = /\s+/g;

function splitLines(text: string) {
  const normalized = text.replace(/\r\n?/g, "\n");
  if (normalized.length === 0) {
    return [""];
  }
  return normalized.split("\n");
}

function normalizeLine(line: string, options: CompareOptions) {
  let value = options.trimLines ? line.trim() : line;

  if (options.ignoreWhitespace) {
    value = value.replace(whitespacePattern, " ").trim();
  }

  if (options.ignorePunctuation) {
    value = value.replace(punctuationPattern, "");
  }

  if (options.ignoreCase) {
    value = value.toLocaleLowerCase();
  }

  return value;
}

function normalizeTextForSimilarity(text: string, options: CompareOptions) {
  return splitLines(text)
    .map((line) => normalizeLine(line, options))
    .join("\n");
}

function prepareLines(text: string, options: CompareOptions) {
  const lines = splitLines(text);
  const keyed = lines.map((textValue, index) => ({
    text: textValue,
    key: normalizeLine(textValue, options),
    originalIndex: index + 1
  }));

  if (!options.sortLines) {
    return keyed;
  }

  return [...keyed].sort((a, b) => {
    const byKey = a.key.localeCompare(b.key);
    return byKey || a.originalIndex - b.originalIndex;
  });
}

function buildLcsTable(leftKeys: string[], rightKeys: string[]) {
  const width = rightKeys.length + 1;
  const table = new Uint32Array((leftKeys.length + 1) * width);

  for (let i = leftKeys.length - 1; i >= 0; i -= 1) {
    for (let j = rightKeys.length - 1; j >= 0; j -= 1) {
      const offset = i * width + j;
      table[offset] =
        leftKeys[i] === rightKeys[j]
          ? table[(i + 1) * width + j + 1] + 1
          : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
    }
  }

  return { table, width };
}

type RawOp =
  | { kind: "equal"; left: PreparedLine; right: PreparedLine }
  | { kind: "delete"; left: PreparedLine }
  | { kind: "add"; right: PreparedLine };

type PreparedLine = ReturnType<typeof prepareLines>[number];

function buildRawOps(left: PreparedLine[], right: PreparedLine[]) {
  const leftKeys = left.map((line) => line.key);
  const rightKeys = right.map((line) => line.key);
  const { table, width } = buildLcsTable(leftKeys, rightKeys);
  const ops: RawOp[] = [];
  let i = 0;
  let j = 0;

  while (i < left.length && j < right.length) {
    if (leftKeys[i] === rightKeys[j]) {
      ops.push({ kind: "equal", left: left[i], right: right[j] });
      i += 1;
      j += 1;
      continue;
    }

    if (table[(i + 1) * width + j] >= table[i * width + j + 1]) {
      ops.push({ kind: "delete", left: left[i] });
      i += 1;
    } else {
      ops.push({ kind: "add", right: right[j] });
      j += 1;
    }
  }

  while (i < left.length) {
    ops.push({ kind: "delete", left: left[i] });
    i += 1;
  }

  while (j < right.length) {
    ops.push({ kind: "add", right: right[j] });
    j += 1;
  }

  return ops;
}

function tokenize(value: string, granularity: CompareGranularity) {
  if (granularity === "char") {
    return Array.from(value);
  }

  const tokens = value.match(/\s+|[A-Za-z0-9_]+|[^\sA-Za-z0-9_]/g);
  return tokens ?? [];
}

function diffSegments(leftText: string, rightText: string, granularity: CompareGranularity) {
  const leftTokens = tokenize(leftText, granularity);
  const rightTokens = tokenize(rightText, granularity);
  const leftKeys = leftTokens;
  const rightKeys = rightTokens;
  const { table, width } = buildLcsTable(leftKeys, rightKeys);
  const leftSegments: Segment[] = [];
  const rightSegments: Segment[] = [];
  let i = 0;
  let j = 0;

  const push = (segments: Segment[], segment: Segment) => {
    const previous = segments[segments.length - 1];
    if (previous?.kind === segment.kind) {
      previous.text += segment.text;
    } else {
      segments.push(segment);
    }
  };

  while (i < leftTokens.length && j < rightTokens.length) {
    if (leftKeys[i] === rightKeys[j]) {
      push(leftSegments, { text: leftTokens[i], kind: "same" });
      push(rightSegments, { text: rightTokens[j], kind: "same" });
      i += 1;
      j += 1;
      continue;
    }

    if (table[(i + 1) * width + j] >= table[i * width + j + 1]) {
      push(leftSegments, { text: leftTokens[i], kind: "delete" });
      i += 1;
    } else {
      push(rightSegments, { text: rightTokens[j], kind: "add" });
      j += 1;
    }
  }

  while (i < leftTokens.length) {
    push(leftSegments, { text: leftTokens[i], kind: "delete" });
    i += 1;
  }

  while (j < rightTokens.length) {
    push(rightSegments, { text: rightTokens[j], kind: "add" });
    j += 1;
  }

  return { leftSegments, rightSegments };
}

function sameSegments(text: string): Segment[] {
  return [{ text, kind: "same" }];
}

function rowId(index: number, kind: DiffKind, leftLine?: number, rightLine?: number) {
  return `${index}-${kind}-${leftLine ?? "x"}-${rightLine ?? "x"}`;
}

function collapseOps(ops: RawOp[], options: CompareOptions) {
  const rows: DiffRow[] = [];
  let index = 0;
  let pointer = 0;

  while (pointer < ops.length) {
    const current = ops[pointer];

    if (current.kind === "equal") {
      rows.push({
        id: rowId(index, "equal", current.left.originalIndex, current.right.originalIndex),
        kind: "equal",
        leftLine: current.left.originalIndex,
        rightLine: current.right.originalIndex,
        leftText: current.left.text,
        rightText: current.right.text,
        leftSegments: sameSegments(current.left.text),
        rightSegments: sameSegments(current.right.text)
      });
      pointer += 1;
      index += 1;
      continue;
    }

    const deleted: PreparedLine[] = [];
    const added: PreparedLine[] = [];

    while (pointer < ops.length && ops[pointer].kind !== "equal") {
      const op = ops[pointer];
      if (op.kind === "delete") {
        deleted.push(op.left);
      } else if (op.kind === "add") {
        added.push(op.right);
      }
      pointer += 1;
    }

    const pairs = Math.max(deleted.length, added.length);
    for (let pairIndex = 0; pairIndex < pairs; pairIndex += 1) {
      const left = deleted[pairIndex];
      const right = added[pairIndex];

      if (left && right) {
        const segments = diffSegments(left.text, right.text, options.granularity);
        rows.push({
          id: rowId(index, "change", left.originalIndex, right.originalIndex),
          kind: "change",
          leftLine: left.originalIndex,
          rightLine: right.originalIndex,
          leftText: left.text,
          rightText: right.text,
          ...segments
        });
      } else if (left) {
        rows.push({
          id: rowId(index, "delete", left.originalIndex),
          kind: "delete",
          leftLine: left.originalIndex,
          leftText: left.text,
          rightText: "",
          leftSegments: [{ text: left.text, kind: "delete" }],
          rightSegments: []
        });
      } else if (right) {
        rows.push({
          id: rowId(index, "add", undefined, right.originalIndex),
          kind: "add",
          rightLine: right.originalIndex,
          leftText: "",
          rightText: right.text,
          leftSegments: [],
          rightSegments: [{ text: right.text, kind: "add" }]
        });
      }
      index += 1;
    }
  }

  return rows;
}

function levenshteinRatio(left: string, right: string) {
  if (left === right) {
    return 1;
  }

  if (left.length === 0 || right.length === 0) {
    return 0;
  }

  const previous = new Uint32Array(right.length + 1);
  const current = new Uint32Array(right.length + 1);

  for (let j = 0; j <= right.length; j += 1) {
    previous[j] = j;
  }

  for (let i = 1; i <= left.length; i += 1) {
    current[0] = i;
    for (let j = 1; j <= right.length; j += 1) {
      const cost = left[i - 1] === right[j - 1] ? 0 : 1;
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + cost);
    }
    previous.set(current);
  }

  const distance = previous[right.length];
  return 1 - distance / Math.max(left.length, right.length);
}

export function compareTexts(leftText: string, rightText: string, options: CompareOptions): DiffResult {
  const left = prepareLines(leftText, options);
  const right = prepareLines(rightText, options);
  const rows = collapseOps(buildRawOps(left, right), options);
  const stats = rows.reduce(
    (accumulator, row) => {
      if (row.kind === "equal") accumulator.unchanged += 1;
      if (row.kind === "add") accumulator.added += 1;
      if (row.kind === "delete") accumulator.deleted += 1;
      if (row.kind === "change") accumulator.changed += 1;
      return accumulator;
    },
    {
      leftLines: left.length,
      rightLines: right.length,
      unchanged: 0,
      added: 0,
      deleted: 0,
      changed: 0,
      similarity: 0
    }
  );

  const leftComparable = normalizeTextForSimilarity(leftText, options).slice(0, 12000);
  const rightComparable = normalizeTextForSimilarity(rightText, options).slice(0, 12000);
  stats.similarity = Math.round(levenshteinRatio(leftComparable, rightComparable) * 100);

  return { rows, stats };
}

export function exportPatch(rows: DiffRow[]) {
  return rows
    .flatMap((row) => {
      if (row.kind === "equal") {
        return [` ${row.leftText}`];
      }
      if (row.kind === "delete") {
        return [`-${row.leftText}`];
      }
      if (row.kind === "add") {
        return [`+${row.rightText}`];
      }
      return [`-${row.leftText}`, `+${row.rightText}`];
    })
    .join("\n");
}

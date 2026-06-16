"use client";

import {
  ArrowDown,
  ArrowUp,
  Copy,
  Download,
  Eraser,
  FileUp,
  GitCompareArrows,
  ListFilter,
  RefreshCw,
  Search,
  Shuffle,
  Sparkles,
  SplitSquareHorizontal,
  WrapText
} from "lucide-react";
import { ChangeEvent, useMemo, useRef, useState, useTransition } from "react";
import { compareTexts, exportPatch, CompareOptions, DiffKind, DiffRow, Segment } from "@/lib/diff";

const sampleLeft = `# Release notes

Text Compare keeps the classic two-panel workflow.
Users paste content, run Compare, and review differences.

Features:
- line-based comparison
- basic cleanup tools
- email sharing

This tool sends text to a server for processing.`;

const sampleRight = `# Product release notes

Text Compare keeps the familiar two-panel workflow.
Users paste content, run Compare, and review precise differences.

Features:
- line and word comparison
- cleanup presets
- private local processing
- exportable reports

This tool compares text in your browser.`;

const defaultOptions: CompareOptions = {
  ignoreCase: false,
  ignoreWhitespace: false,
  trimLines: true,
  ignorePunctuation: false,
  sortLines: false,
  granularity: "word"
};

type ViewMode = "split" | "unified";
type EditorSide = "left" | "right";

function cls(...values: Array<string | false | null | undefined>) {
  return values.filter(Boolean).join(" ");
}

function Stat({ label, value, tone }: { label: string; value: string | number; tone?: string }) {
  return (
    <div className="stat">
      <span>{label}</span>
      <strong className={tone}>{value}</strong>
    </div>
  );
}

function Toggle({
  checked,
  label,
  onChange
}: {
  checked: boolean;
  label: string;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="toggle">
      <input checked={checked} onChange={(event) => onChange(event.target.checked)} type="checkbox" />
      <span>{label}</span>
    </label>
  );
}

function IconButton({
  children,
  label,
  onClick
}: {
  children: React.ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <button aria-label={label} className="icon-button" onClick={onClick} title={label} type="button">
      {children}
    </button>
  );
}

function renderSegments(segments: Segment[]) {
  if (segments.length === 0) {
    return <span className="empty-line"> </span>;
  }

  return segments.map((segment, index) => (
    <span className={segment.kind === "same" ? undefined : `segment ${segment.kind}`} key={`${index}-${segment.kind}`}>
      {segment.text}
    </span>
  ));
}

function lineClass(kind: DiffKind) {
  return cls("diff-line", kind !== "equal" && kind);
}

function Editor({
  label,
  side,
  value,
  onChange,
  onUpload,
  onTransform
}: {
  label: string;
  side: EditorSide;
  value: string;
  onChange: (value: string) => void;
  onUpload: (side: EditorSide, file: File) => void;
  onTransform: (side: EditorSide, action: string) => void;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const lines = value.length === 0 ? 0 : value.replace(/\r\n?/g, "\n").split("\n").length;
  const words = value.trim() ? value.trim().split(/\s+/).length : 0;

  return (
    <section className="editor-panel">
      <div className="editor-head">
        <div>
          <h2>{label}</h2>
          <p>
            {lines} lines / {words} words / {value.length} chars
          </p>
        </div>
        <div className="editor-actions">
          <IconButton label={`Upload ${label}`} onClick={() => fileInputRef.current?.click()}>
            <FileUp size={18} />
          </IconButton>
          <IconButton label={`Copy ${label}`} onClick={() => navigator.clipboard.writeText(value)}>
            <Copy size={18} />
          </IconButton>
        </div>
      </div>
      <textarea
        aria-label={label}
        onChange={(event) => onChange(event.target.value)}
        placeholder={`Paste ${label.toLowerCase()} here`}
        spellCheck={false}
        value={value}
      />
      <div className="transform-bar" aria-label={`${label} transforms`}>
        <button onClick={() => onTransform(side, "lower")} type="button">
          lower
        </button>
        <button onClick={() => onTransform(side, "sort")} type="button">
          sort
        </button>
        <button onClick={() => onTransform(side, "spaces")} type="button">
          spaces
        </button>
        <button onClick={() => onTransform(side, "linebreaks")} type="button">
          line breaks
        </button>
      </div>
      <input
        accept=".txt,.md,.json,.csv,.xml,.html,.css,.js,.ts,.tsx,.jsx,.log"
        className="hidden-input"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) onUpload(side, file);
          event.target.value = "";
        }}
        ref={fileInputRef}
        type="file"
      />
    </section>
  );
}

function MiniMap({
  rows,
  activeIndex,
  onSelect
}: {
  rows: DiffRow[];
  activeIndex: number;
  onSelect: (index: number) => void;
}) {
  const changedRows = rows
    .map((row, index) => ({ row, index }))
    .filter(({ row }) => row.kind !== "equal");

  if (changedRows.length === 0) {
    return <div className="mini-map empty">No differences</div>;
  }

  return (
    <div className="mini-map" aria-label="Difference map">
      {changedRows.map(({ row, index }) => (
        <button
          aria-label={`Jump to change ${index + 1}`}
          className={cls("map-mark", row.kind, activeIndex === index && "active")}
          key={row.id}
          onClick={() => onSelect(index)}
          style={{ top: `${Math.max(0, Math.min(96, (index / Math.max(1, rows.length - 1)) * 96))}%` }}
          type="button"
        />
      ))}
    </div>
  );
}

export function TextComparer() {
  const [leftText, setLeftText] = useState(sampleLeft);
  const [rightText, setRightText] = useState(sampleRight);
  const [options, setOptions] = useState(defaultOptions);
  const [viewMode, setViewMode] = useState<ViewMode>("split");
  const [showUnchanged, setShowUnchanged] = useState(true);
  const [wrapLines, setWrapLines] = useState(true);
  const [query, setQuery] = useState("");
  const [activeChange, setActiveChange] = useState(0);
  const [isPending, startTransition] = useTransition();
  const rowRefs = useRef<Array<HTMLDivElement | null>>([]);

  const result = useMemo(() => compareTexts(leftText, rightText, options), [leftText, options, rightText]);
  const changedIndexes = useMemo(
    () => result.rows.map((row, index) => (row.kind === "equal" ? -1 : index)).filter((index) => index >= 0),
    [result.rows]
  );
  const visibleRows = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase();
    return result.rows.filter((row) => {
      if (!showUnchanged && row.kind === "equal") return false;
      if (!normalizedQuery) return true;
      return `${row.leftText}\n${row.rightText}`.toLocaleLowerCase().includes(normalizedQuery);
    });
  }, [query, result.rows, showUnchanged]);

  const updateOption = <K extends keyof CompareOptions>(key: K, value: CompareOptions[K]) => {
    startTransition(() => {
      setOptions((current) => ({ ...current, [key]: value }));
    });
  };

  const scrollToIndex = (index: number) => {
    const target = rowRefs.current[index];
    target?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  const jump = (direction: "next" | "previous") => {
    if (changedIndexes.length === 0) return;
    const currentPosition = Math.max(
      0,
      changedIndexes.findIndex((index) => index >= activeChange)
    );
    const nextPosition =
      direction === "next"
        ? (currentPosition + 1) % changedIndexes.length
        : (currentPosition - 1 + changedIndexes.length) % changedIndexes.length;
    const nextIndex = changedIndexes[nextPosition];
    setActiveChange(nextIndex);
    scrollToIndex(nextIndex);
  };

  const handleUpload = async (side: EditorSide, file: File) => {
    const text = await file.text();
    if (side === "left") {
      setLeftText(text);
    } else {
      setRightText(text);
    }
  };

  const transformText = (value: string, action: string) => {
    if (action === "lower") return value.toLocaleLowerCase();
    if (action === "sort") return [...value.replace(/\r\n?/g, "\n").split("\n")].sort().join("\n");
    if (action === "spaces") return value.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n");
    if (action === "linebreaks") return value.replace(/\s*\n\s*/g, " ");
    return value;
  };

  const handleTransform = (side: EditorSide, action: string) => {
    if (side === "left") {
      setLeftText((value) => transformText(value, action));
    } else {
      setRightText((value) => transformText(value, action));
    }
  };

  const downloadPatch = () => {
    const blob = new Blob([exportPatch(result.rows)], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "text-comparison.patch";
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const loadSample = () => {
    setLeftText(sampleLeft);
    setRightText(sampleRight);
  };

  const clearAll = () => {
    setLeftText("");
    setRightText("");
  };

  const swapTexts = () => {
    setLeftText(rightText);
    setRightText(leftText);
  };

  return (
    <main className="app-shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">
            <GitCompareArrows size={22} />
          </span>
          <div>
            <h1>Advanced Text Comparer</h1>
            <p>Private browser diffing for drafts, code, logs, contracts, and data files.</p>
          </div>
        </div>
        <div className="top-actions">
          <button className="secondary-button" onClick={loadSample} type="button">
            <Sparkles size={17} />
            sample
          </button>
          <button className="secondary-button" onClick={swapTexts} type="button">
            <Shuffle size={17} />
            swap
          </button>
          <button className="secondary-button" onClick={clearAll} type="button">
            <Eraser size={17} />
            clear
          </button>
          <button className="primary-button" onClick={downloadPatch} type="button">
            <Download size={17} />
            patch
          </button>
        </div>
      </header>

      <section className="workbench">
        <div className="editor-grid">
          <Editor
            label="Original"
            onChange={setLeftText}
            onTransform={handleTransform}
            onUpload={handleUpload}
            side="left"
            value={leftText}
          />
          <Editor
            label="Changed"
            onChange={setRightText}
            onTransform={handleTransform}
            onUpload={handleUpload}
            side="right"
            value={rightText}
          />
        </div>

        <aside className="control-panel" aria-label="Comparison controls">
          <div className="control-section">
            <h2>Compare</h2>
            <div className="segmented">
              <button
                className={options.granularity === "word" ? "active" : undefined}
                onClick={() => updateOption("granularity", "word")}
                type="button"
              >
                word
              </button>
              <button
                className={options.granularity === "char" ? "active" : undefined}
                onClick={() => updateOption("granularity", "char")}
                type="button"
              >
                char
              </button>
            </div>
            <Toggle checked={options.trimLines} label="Trim line edges" onChange={(value) => updateOption("trimLines", value)} />
            <Toggle
              checked={options.ignoreWhitespace}
              label="Ignore whitespace"
              onChange={(value) => updateOption("ignoreWhitespace", value)}
            />
            <Toggle checked={options.ignoreCase} label="Ignore case" onChange={(value) => updateOption("ignoreCase", value)} />
            <Toggle
              checked={options.ignorePunctuation}
              label="Ignore punctuation"
              onChange={(value) => updateOption("ignorePunctuation", value)}
            />
            <Toggle checked={options.sortLines} label="Sort before compare" onChange={(value) => updateOption("sortLines", value)} />
          </div>

          <div className="control-section">
            <h2>View</h2>
            <div className="segmented">
              <button className={viewMode === "split" ? "active" : undefined} onClick={() => setViewMode("split")} type="button">
                <SplitSquareHorizontal size={15} />
                split
              </button>
              <button className={viewMode === "unified" ? "active" : undefined} onClick={() => setViewMode("unified")} type="button">
                <ListFilter size={15} />
                unified
              </button>
            </div>
            <Toggle checked={showUnchanged} label="Show unchanged" onChange={setShowUnchanged} />
            <Toggle checked={wrapLines} label="Wrap lines" onChange={setWrapLines} />
            <div className="search-box">
              <Search size={16} />
              <input aria-label="Search diff" onChange={(event) => setQuery(event.target.value)} placeholder="Find in diff" value={query} />
            </div>
          </div>
        </aside>
      </section>

      <section className="results-panel">
        <div className="results-head">
          <div className="stats-grid">
            <Stat label="Similarity" tone="tone-blue" value={`${result.stats.similarity}%`} />
            <Stat label="Changed" tone="tone-amber" value={result.stats.changed} />
            <Stat label="Added" tone="tone-green" value={result.stats.added} />
            <Stat label="Deleted" tone="tone-red" value={result.stats.deleted} />
            <Stat label="Unchanged" value={result.stats.unchanged} />
          </div>
          <div className="jump-controls">
            <IconButton label="Previous difference" onClick={() => jump("previous")}>
              <ArrowUp size={18} />
            </IconButton>
            <IconButton label="Next difference" onClick={() => jump("next")}>
              <ArrowDown size={18} />
            </IconButton>
            <span className={cls("pending", isPending && "visible")}>
              <RefreshCw size={15} />
              updating
            </span>
          </div>
        </div>

        <div className="diff-layout">
          <MiniMap activeIndex={activeChange} onSelect={(index) => {
            setActiveChange(index);
            scrollToIndex(index);
          }} rows={result.rows} />
          <div className={cls("diff-view", viewMode, wrapLines && "wrap")}>
            {visibleRows.length === 0 ? (
              <div className="empty-state">No rows match the current filters.</div>
            ) : (
              visibleRows.map((row) => {
                const rowIndex = result.rows.indexOf(row);
                return viewMode === "split" ? (
                  <div
                    className={cls(lineClass(row.kind), activeChange === rowIndex && "focused")}
                    key={row.id}
                    ref={(node) => {
                      rowRefs.current[rowIndex] = node;
                    }}
                  >
                    <div className="line-number">{row.leftLine ?? ""}</div>
                    <pre>{renderSegments(row.leftSegments)}</pre>
                    <div className="line-number">{row.rightLine ?? ""}</div>
                    <pre>{renderSegments(row.rightSegments)}</pre>
                  </div>
                ) : (
                  <div
                    className={cls("unified-group", row.kind, activeChange === rowIndex && "focused")}
                    key={row.id}
                    ref={(node) => {
                      rowRefs.current[rowIndex] = node;
                    }}
                  >
                    {row.kind === "change" || row.kind === "delete" ? (
                      <div className="unified-line delete">
                        <span>-</span>
                        <span className="line-number">{row.leftLine ?? ""}</span>
                        <pre>{renderSegments(row.leftSegments)}</pre>
                      </div>
                    ) : null}
                    {row.kind === "change" || row.kind === "add" ? (
                      <div className="unified-line add">
                        <span>+</span>
                        <span className="line-number">{row.rightLine ?? ""}</span>
                        <pre>{renderSegments(row.rightSegments)}</pre>
                      </div>
                    ) : null}
                    {row.kind === "equal" ? (
                      <div className="unified-line">
                        <span> </span>
                        <span className="line-number">{row.leftLine}</span>
                        <pre>{renderSegments(row.leftSegments)}</pre>
                      </div>
                    ) : null}
                  </div>
                );
              })
            )}
          </div>
        </div>
      </section>
    </main>
  );
}

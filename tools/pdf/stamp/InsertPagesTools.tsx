"use client";

/** Duplicate PDF pages and Insert blank PDF pages: pages are added to the original document, nothing else changes. */
import { useId, useState, type ReactNode } from "react";
import { format } from "@/lib/i18n/format";
import type { Messages } from "@/lib/i18n/messages";
import type { FileInputSpec } from "@/lib/registry/types";
import type { ToolUiProps } from "@/tools/types";
import type { BlankSize, DuplicateOptions } from "./insert-pages";
import { PageScope, StampInput, StampResult, StampRunButton, usePageScope, useStampJob } from "./StampFrame";

const COUNTS = Array.from({ length: 10 }, (_, i) => i + 1);
type Ui = Record<"resultTitle" | "addedSummary" | "previewAlt" | "changeSettings" | "pages" | "allPages" | "somePages" | "pagesLabel" | "run", string>;

function Shell({ slug, input, ui, children, run }: { slug: string; input: FileInputSpec; ui: Ui; children: (pageCount: number, scope: ReturnType<typeof usePageScope>) => ReactNode; run: (job: ReturnType<typeof useStampJob>, scope: ReturnType<typeof usePageScope>) => void }) {
  const job = useStampJob(slug, input);
  const scope = usePageScope(job.pageCount);
  if (job.phase.kind === "done") {
    return <StampResult job={job} title={ui.resultTitle} summary={(d, total) => format(ui.addedSummary, { count: d.count, total: total + d.count })} previewAlt={(page) => format(ui.previewAlt, { page })} changeSettings={ui.changeSettings} previewTestId="insert-preview" />;
  }
  return (
    <div className="space-y-5">
      <StampInput job={job} input={input} prefix="insert" />
      {job.pageCount > 0 && (
        <fieldset disabled={job.busy} className="card grid gap-5 p-4 sm:grid-cols-2 sm:p-5">
          <div className="space-y-4">{children(job.pageCount, scope)}</div>
          <div>
            <PageScope scope={scope} labels={{ legend: ui.pages, all: ui.allPages, some: ui.somePages, input: ui.pagesLabel }} prefix="insert" />
          </div>
          <div className="sm:col-span-2">
            <StampRunButton job={job} label={ui.run} disabled={!!scope.error} testId="insert-run" onClick={() => run(job, scope)} />
          </div>
        </fieldset>
      )}
    </div>
  );
}

function CountSelect({ label, value, onChange, testId }: { label: string; value: number; onChange: (v: number) => void; testId: string }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="text-sm font-semibold">
        {label}
      </label>
      <select id={id} className="input mt-1" value={value} onChange={(e) => onChange(Number(e.target.value))} data-testid={testId}>
        {COUNTS.map((n) => (
          <option key={n} value={n}>
            {n}
          </option>
        ))}
      </select>
    </div>
  );
}

function Radios<T extends string>({ legend, value, options, onChange }: { legend: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  const id = useId();
  return (
    <fieldset>
      <legend className="mb-1 text-sm font-semibold">{legend}</legend>
      <div className="space-y-1">
        {options.map(([v, label]) => (
          <label key={v} className="flex items-center gap-2 text-sm">
            <input type="radio" name={id} checked={value === v} onChange={() => onChange(v)} className="accent-[var(--color-accent)] size-4" />
            {label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function DuplicatePagesTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = (messages as Messages["tools"]["duplicate-pdf-pages"]).ui;
  const [copies, setCopies] = useState(1);
  const [placement, setPlacement] = useState<DuplicateOptions["placement"]>("after-each");
  return (
    <Shell
      slug={slug}
      input={input}
      ui={ui}
      run={(job, scope) => {
        const pages = scope.list;
        // First copy: right after the first chosen page, or after the last page.
        const first = placement === "after-each" ? pages[0]! + 2 : job.pageCount + 1;
        void job.run("duplicate", { options: { pages, copies, placement } }, ui.suffix, first, (r) => r.added, (r) => (r.skippedWidgets ? [format(ui.widgetsNote, { count: r.skippedWidgets })] : []));
      }}
    >
      {() => (
        <>
          <CountSelect label={ui.copies} value={copies} onChange={setCopies} testId="duplicate-copies" />
          <Radios
            legend={ui.placement}
            value={placement}
            onChange={setPlacement}
            options={[
              ["after-each", ui.placements["after-each"]],
              ["at-end", ui.placements["at-end"]],
            ]}
          />
        </>
      )}
    </Shell>
  );
}

export function InsertBlankPagesTool({ slug, input, messages }: ToolUiProps<FileInputSpec>) {
  const ui = (messages as Messages["tools"]["insert-blank-pdf-pages"]).ui;
  const [count, setCount] = useState(1);
  const [where, setWhere] = useState<"before" | "after">("after");
  const [size, setSize] = useState<BlankSize>("match");
  return (
    <Shell
      slug={slug}
      input={input}
      ui={ui}
      run={(job, scope) => {
        const pages = scope.list;
        const first = where === "after" ? pages[0]! + 2 : pages[0]! + 1;
        void job.run("blank", { options: { pages, count, where, size } }, ui.suffix, first, (r) => r.added);
      }}
    >
      {() => (
        <>
          <CountSelect label={ui.count} value={count} onChange={setCount} testId="blank-count" />
          <Radios
            legend={ui.where}
            value={where}
            onChange={setWhere}
            options={[
              ["after", ui.wheres.after],
              ["before", ui.wheres.before],
            ]}
          />
          <Radios
            legend={ui.size}
            value={size}
            onChange={setSize}
            options={[
              ["match", ui.sizes.match],
              ["a4", ui.sizes.a4],
              ["letter", ui.sizes.letter],
            ]}
          />
        </>
      )}
    </Shell>
  );
}

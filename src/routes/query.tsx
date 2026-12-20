import {
  Link,
  createFileRoute,
  useNavigate,
  useRouter,
} from "@tanstack/react-router";
import { ArrowDown, ArrowUp, RefreshCw, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { AppShell } from "@/client/components/AppShell";
import { Panel } from "@/client/components/blocks";
import { CheckRow } from "@/client/components/CheckRow";
import { Choice } from "@/client/components/Choice";
import { ConfirmDialog } from "@/client/components/ConfirmDialog";
import { EmptyState } from "@/client/components/EmptyState";
import { PageHeader } from "@/client/components/PageHeader";
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@/client/components/ui/alert";
import { Button } from "@/client/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/client/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/client/components/ui/dialog";
import { Input } from "@/client/components/ui/input";
import { Label } from "@/client/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/client/components/ui/table";
import {
  deleteQueryFn,
  getQueryPage,
  runQueryFn,
  saveQueryFn,
} from "@/serverFunctions/query";

export const Route = createFileRoute("/query")({
  validateSearch: (search: Record<string, unknown>): { saved?: string } =>
    typeof search.saved === "string" ? { saved: search.saved } : {},
  loaderDeps: ({ search }) => ({ saved: search.saved }),
  loader: ({ deps }) => getQueryPage({ data: { saved: deps.saved } }),
  head: () => ({ meta: [{ title: "Query · Data Connector" }] }),
  component: QueryPage,
});

type Loaded = Awaited<ReturnType<typeof getQueryPage>>;
type Spec = {
  source: string;
  fields: string[];
  datePreset: string | null;
  dateFrom: string | null;
  dateTo: string | null;
  accounts: string[];
};
type Result = NonNullable<Awaited<ReturnType<typeof runQueryFn>>["result"]>;

const CUSTOM = "custom";
const PAGE_SIZE = 25;

function initialSpec(open: Loaded["open"]): Spec {
  if (!open) {
    return {
      source: "ga4",
      fields: [],
      datePreset: "last_30d",
      dateFrom: null,
      dateTo: null,
      accounts: [],
    };
  }
  return {
    source: open.source,
    fields: open.fields,
    datePreset: open.dateFrom ? null : (open.datePreset ?? "last_30d"),
    dateFrom: open.dateFrom ?? null,
    dateTo: open.dateTo ?? null,
    accounts: open.accounts,
  };
}

function QueryPage() {
  const data = Route.useLoaderData();
  // A fresh builder for each saved query opened.
  return <Builder key={data.open?.id ?? "new"} data={data} />;
}

function Builder({ data }: { data: Loaded }) {
  const router = useRouter();
  const navigate = useNavigate();
  const [spec, setSpec] = useState<Spec>(() => initialSpec(data.open));
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState<"run" | "refresh" | null>(null);
  const [saving, setSaving] = useState(false);
  const [naming, setNaming] = useState(false);
  const [deleting, setDeleting] = useState<{ id: string; name: string } | null>(
    null,
  );

  const source =
    data.sources.find((s) => s.key === spec.source) ?? data.sources[0]!;
  const accounts = data.accounts.filter(
    (a) => spec.source === "all" || a.source === spec.source,
  );
  const accountId = (a: (typeof accounts)[number]) =>
    spec.source === "all" ? `${a.source}__${a.externalId}` : a.externalId;
  const update = (change: Partial<Spec>) =>
    setSpec((current) => ({ ...current, ...change }));
  const toggle = (list: string[], value: string, on: boolean) =>
    on
      ? [...list.filter((v) => v !== value), value]
      : list.filter((v) => v !== value);

  async function run(refresh: boolean) {
    setRunning(refresh ? "refresh" : "run");
    setError(null);
    try {
      const answer = await runQueryFn({ data: { spec, refresh } });
      setResult(answer.result);
      setError(answer.error);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The query failed.");
    } finally {
      setRunning(null);
    }
  }

  async function save(name: string, asNew: boolean) {
    setSaving(true);
    try {
      const saved = await saveQueryFn({
        data: { id: asNew ? undefined : data.open?.id, name, spec },
      });
      toast.success("Query saved");
      setNaming(false);
      if (saved.id !== data.open?.id)
        await navigate({ to: "/query", search: { saved: saved.id } });
      else await router.invalidate();
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Couldn't save it.");
    } finally {
      setSaving(false);
    }
  }

  const presetValue =
    spec.dateFrom !== null || spec.datePreset === null
      ? CUSTOM
      : spec.datePreset;

  return (
    <AppShell>
      <PageHeader
        title="Query"
        description={data.open ? data.open.name : undefined}
        actions={
          <>
            <Button
              variant="outline"
              render={
                <Link
                  to="/api-access"
                  search={
                    data.open
                      ? { saved: data.open.id }
                      : { spec: JSON.stringify(spec) }
                  }
                />
              }
            >
              API URL
            </Button>
            {data.open ? (
              <Button variant="outline" onClick={() => setNaming(true)}>
                Save as new
              </Button>
            ) : null}
            <Button
              variant="outline"
              disabled={spec.fields.length === 0}
              pending={saving && !naming}
              onClick={() =>
                data.open ? save(data.open.name, false) : setNaming(true)
              }
            >
              Save
            </Button>
          </>
        }
      />

      {data.missing ? (
        <Alert data-testid="saved-missing">
          <AlertDescription>That saved query doesn't exist.</AlertDescription>
        </Alert>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_16rem]">
        <Card>
          <CardContent className="space-y-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="source">Source</Label>
                <Choice
                  id="source"
                  testId="source-select"
                  value={spec.source}
                  items={data.sources.map((s) => ({
                    value: s.key,
                    label: s.name,
                  }))}
                  onChange={(value) => {
                    const known = new Set(
                      data.sources
                        .find((s) => s.key === value)
                        ?.fields.map((f) => f.key),
                    );
                    update({
                      source: value,
                      fields: spec.fields.filter((f) => known.has(f)),
                      accounts: [],
                    });
                  }}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="dates">Dates</Label>
                <Choice
                  id="dates"
                  testId="date-select"
                  value={presetValue}
                  items={[
                    ...data.presets,
                    { value: CUSTOM, label: "Custom range" },
                  ]}
                  onChange={(value) =>
                    value === CUSTOM
                      ? update({
                          datePreset: null,
                          dateFrom: spec.dateFrom ?? "",
                          dateTo: spec.dateTo ?? "",
                        })
                      : update({
                          datePreset: value,
                          dateFrom: null,
                          dateTo: null,
                        })
                  }
                />
              </div>
            </div>
            {presetValue === CUSTOM ? (
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="from">From</Label>
                  <Input
                    id="from"
                    type="date"
                    value={spec.dateFrom ?? ""}
                    onChange={(e) => update({ dateFrom: e.target.value })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="to">To</Label>
                  <Input
                    id="to"
                    type="date"
                    value={spec.dateTo ?? ""}
                    onChange={(e) => update({ dateTo: e.target.value })}
                  />
                </div>
              </div>
            ) : null}

            {(["dimension", "metric"] as const).map((kind) => (
              <fieldset key={kind} className="space-y-2">
                <legend className="text-sm font-medium">
                  {kind === "dimension" ? "Dimensions" : "Metrics"}
                </legend>
                <div className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3">
                  {source.fields
                    .filter((f) => f.kind === kind)
                    .map((f) => (
                      <CheckRow
                        key={f.key}
                        label={f.key}
                        checked={spec.fields.includes(f.key)}
                        onChange={(on) =>
                          update({ fields: toggle(spec.fields, f.key, on) })
                        }
                      >
                        <span className="font-mono text-xs">{f.key}</span>
                      </CheckRow>
                    ))}
                </div>
              </fieldset>
            ))}

            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">Accounts</legend>
              {accounts.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No accounts for this source.{" "}
                  <Link
                    to="/"
                    className="text-link underline-offset-4 hover:underline"
                  >
                    Add one
                  </Link>
                </p>
              ) : (
                <div className="space-y-2">
                  <CheckRow
                    label="All accounts"
                    checked={spec.accounts.length === 0}
                    onChange={(on) => on && update({ accounts: [] })}
                  />
                  {accounts.map((a) => (
                    <CheckRow
                      key={a.id}
                      label={`${a.name} (${a.externalId})`}
                      checked={spec.accounts.includes(accountId(a))}
                      onChange={(on) =>
                        update({
                          accounts: toggle(spec.accounts, accountId(a), on),
                        })
                      }
                    />
                  ))}
                </div>
              )}
            </fieldset>

            <div className="flex flex-wrap gap-2">
              <Button
                disabled={spec.fields.length === 0}
                pending={running === "run"}
                onClick={() => run(false)}
              >
                Run
              </Button>
              <Button
                variant="outline"
                disabled={spec.fields.length === 0}
                pending={running === "refresh"}
                onClick={() => run(true)}
              >
                <RefreshCw />
                Refresh
              </Button>
            </div>
          </CardContent>
        </Card>

        <Card data-testid="saved-queries" className="self-start">
          <CardHeader>
            <CardTitle>Saved queries</CardTitle>
          </CardHeader>
          <CardContent>
            {data.savedQueries.length === 0 ? (
              <p className="text-sm text-muted-foreground">None yet.</p>
            ) : (
              <ul className="space-y-1">
                {data.savedQueries.map((q) => (
                  <li
                    key={q.id}
                    className="flex items-center justify-between gap-2"
                  >
                    <Link
                      to="/query"
                      search={{ saved: q.id }}
                      className="min-w-0 truncate text-sm hover:underline data-[status=active]:font-medium"
                    >
                      {q.name}
                    </Link>
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      aria-label={`Delete ${q.name}`}
                      onClick={() => setDeleting(q)}
                    >
                      <Trash2 />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>

      {error ? (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {result ? (
        <Preview
          key={result.fetchedAt + result.columns.join()}
          result={result}
        />
      ) : null}

      {naming ? (
        <NameDialog
          pending={saving}
          onClose={() => setNaming(false)}
          onSave={(name) => save(name, true)}
        />
      ) : null}
      {deleting ? (
        <ConfirmDialog
          title={`Delete ${deleting.name}?`}
          confirmLabel="Delete"
          destructive
          onClose={() => setDeleting(null)}
          onConfirm={async () => {
            await deleteQueryFn({ data: { id: deleting.id } });
            setDeleting(null);
            if (data.open?.id === deleting.id)
              await navigate({ to: "/query", search: {} });
            else await router.invalidate();
          }}
        >
          Syncs made from it are deleted too.
        </ConfirmDialog>
      ) : null}
    </AppShell>
  );
}

function NameDialog({
  pending,
  onClose,
  onSave,
}: {
  pending: boolean;
  onClose: () => void;
  onSave: (name: string) => void;
}) {
  const [name, setName] = useState("");
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (name.trim()) onSave(name.trim());
          }}
        >
          <DialogHeader>
            <DialogTitle>Save query</DialogTitle>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="query-name">Name</Label>
            <Input
              id="query-name"
              value={name}
              autoFocus
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" size="lg" onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="submit"
              size="lg"
              disabled={!name.trim()}
              pending={pending}
            >
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const number = new Intl.NumberFormat();

function Preview({ result }: { result: Result }) {
  const [sort, setSort] = useState<{ column: string; desc: boolean } | null>(
    null,
  );
  const [page, setPage] = useState(0);
  const sorted = useMemo(() => {
    if (!sort) return result.rows;
    const factor = sort.desc ? -1 : 1;
    return [...result.rows].sort((a, b) => {
      const x = a[sort.column],
        y = b[sort.column];
      if (x === y) return 0;
      if (x === null || x === undefined) return 1;
      if (y === null || y === undefined) return -1;
      return (
        (typeof x === "number" && typeof y === "number"
          ? x - y
          : String(x).localeCompare(String(y))) * factor
      );
    });
  }, [result.rows, sort]);
  const pages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  const shown = sorted.slice(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE);

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold" data-testid="row-count">
          {number.format(result.rows.length)}{" "}
          {result.rows.length === 1 ? "row" : "rows"}
        </h2>
        <span className="text-sm text-muted-foreground">
          {result.range.from} to {result.range.to} · fetched{" "}
          {new Date(result.fetchedAt).toLocaleString()}
        </span>
      </div>
      {result.errors.length ? (
        <Alert variant="destructive" data-testid="source-errors">
          <AlertTitle>Some sources failed</AlertTitle>
          <AlertDescription>
            <ul>
              {result.errors.map((e) => (
                <li key={e.source}>{e.message}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      ) : null}
      {result.rows.length === 0 ? (
        <EmptyState
          title="No rows"
          description="Nothing matched these dates and accounts."
        />
      ) : (
        <>
          <Panel padded={false}>
            <Table data-testid="preview-table">
              <TableHeader>
                <TableRow>
                  {result.columns.map((column) => (
                    <TableHead
                      key={column}
                      aria-sort={
                        sort?.column === column
                          ? sort.desc
                            ? "descending"
                            : "ascending"
                          : "none"
                      }
                    >
                      <button
                        type="button"
                        aria-label={`Sort by ${column}`}
                        className="inline-flex items-center gap-1 font-mono text-xs font-medium hover:text-foreground"
                        onClick={() => {
                          setPage(0);
                          setSort((current) =>
                            current?.column === column
                              ? { column, desc: !current.desc }
                              : { column, desc: false },
                          );
                        }}
                      >
                        {column}
                        {sort?.column === column ? (
                          sort.desc ? (
                            <ArrowDown className="size-3" />
                          ) : (
                            <ArrowUp className="size-3" />
                          )
                        ) : null}
                      </button>
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {shown.map((row, i) => (
                  <TableRow key={page * PAGE_SIZE + i}>
                    {result.columns.map((column) => {
                      const value = row[column];
                      return (
                        <TableCell
                          key={column}
                          className={
                            typeof value === "number"
                              ? "text-right tabular-nums"
                              : "max-w-64 truncate"
                          }
                        >
                          {typeof value === "number"
                            ? number.format(value)
                            : (value ?? "")}
                        </TableCell>
                      );
                    })}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Panel>
          <div className="flex items-center justify-end gap-2 text-sm">
            <span className="text-muted-foreground">
              Page {page + 1} of {pages}
            </span>
            <Button
              size="sm"
              variant="outline"
              aria-label="Previous page"
              disabled={page === 0}
              onClick={() => setPage(page - 1)}
            >
              Previous
            </Button>
            <Button
              size="sm"
              variant="outline"
              aria-label="Next page"
              disabled={page >= pages - 1}
              onClick={() => setPage(page + 1)}
            >
              Next
            </Button>
          </div>
        </>
      )}
    </section>
  );
}

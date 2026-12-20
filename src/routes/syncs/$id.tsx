import { Link, createFileRoute, useNavigate, useRouter } from "@tanstack/react-router";
import { ChevronLeft } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { AppShell } from "@/client/components/AppShell";
import { Panel } from "@/client/components/blocks";
import { ConfirmDialog } from "@/client/components/ConfirmDialog";
import { EmptyState } from "@/client/components/EmptyState";
import { PageHeader } from "@/client/components/PageHeader";
import { SheetsAccess } from "@/client/components/SheetsAccess";
import { Alert, AlertDescription } from "@/client/components/ui/alert";
import { Badge } from "@/client/components/ui/badge";
import { Button } from "@/client/components/ui/button";
import { Card, CardContent } from "@/client/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/client/components/ui/dialog";
import { Input } from "@/client/components/ui/input";
import { Label } from "@/client/components/ui/label";
import { Switch } from "@/client/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/client/components/ui/table";
import { deleteTaskFn, getTaskPage, startRunFn, updateTaskFn } from "@/serverFunctions/syncs";

export const Route = createFileRoute("/syncs/$id")({
  loader: ({ params }) => getTaskPage({ data: { id: params.id } }),
  head: ({ loaderData }) => ({
    meta: [{ title: `${loaderData?.found?.task.name ?? "Sync"} · Data Connector` }],
  }),
  component: TaskPage,
});

const KIND = { scheduled: "Scheduled", manual: "Manual", backfill: "Backfill" } as const;
const STATUS = {
  queued: ["Queued", "outline"],
  running: ["Running", "info"],
  succeeded: ["Succeeded", "success"],
  failed: ["Failed", "destructive"],
} as const;

const back = (
  <Link to="/syncs" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
    <ChevronLeft className="size-4" />
    Sheet syncs
  </Link>
);

function TaskPage() {
  const { found, sheets } = Route.useLoaderData();
  const router = useRouter();
  const navigate = useNavigate();
  const [backfilling, setBackfilling] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [pending, setPending] = useState<string | null>(null);

  const busy = found?.runs.some((r) => r.status === "queued" || r.status === "running");
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => void router.invalidate(), 1500);
    return () => clearInterval(timer);
  }, [busy, router]);

  if (!found) {
    return (
      <AppShell>
        <PageHeader title="Sync" backLink={back} />
        <div data-testid="sync-missing">
          <EmptyState kind="filtered" title="Sync not found" description="It was deleted, or it isn't yours." />
        </div>
      </AppShell>
    );
  }
  const { task, runs } = found;

  async function act(name: string, work: () => Promise<unknown>) {
    setPending(name);
    try {
      await work();
      await router.invalidate();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "That didn't work.");
    } finally {
      setPending(null);
    }
  }

  return (
    <AppShell>
      <PageHeader
        title={task.name}
        backLink={back}
        actions={
          <>
            <Button
              variant="outline"
              disabled={sheets.state !== "ready"}
              pending={pending === "run"}
              onClick={() => act("run", () => startRunFn({ data: { id: task.id } }))}
            >
              Run now
            </Button>
            <Button variant="outline" disabled={sheets.state !== "ready"} onClick={() => setBackfilling(true)}>
              Backfill
            </Button>
            <Button variant="destructive" onClick={() => setDeleting(true)}>
              Delete
            </Button>
          </>
        }
      />
      <SheetsAccess sheets={sheets} />

      <Card>
        <CardContent>
          <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
            <Detail term="Saved query">{task.queryName ?? "—"}</Detail>
            <Detail term="Spreadsheet">
              {task.spreadsheetName ?? task.spreadsheetId} <span className="text-muted-foreground">· tab {task.tab}</span>
            </Detail>
            <Detail term="Schedule">{task.schedule === "daily" ? "Daily" : "Hourly"}</Detail>
            <Detail term="Next run">
              <span data-testid="next-run">{task.active ? new Date(task.nextRunAt).toLocaleString() : "—"}</span>
            </Detail>
            <div className="flex items-center gap-3 sm:col-span-2">
              <Switch
                aria-label="Active"
                checked={task.active}
                disabled={pending === "active"}
                onCheckedChange={(active) => act("active", () => updateTaskFn({ data: { id: task.id, active } }))}
              />
              <span data-testid="task-state">{task.active ? "Active" : "Paused"}</span>
            </div>
          </dl>
        </CardContent>
      </Card>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Runs</h2>
        {runs.length === 0 ? (
          <EmptyState title="No runs yet" description="Runs appear here as they start." />
        ) : (
          <Panel padded={false}>
            <Table data-testid="runs-table">
              <TableHeader>
                <TableRow>
                  <TableHead>Kind</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Rows</TableHead>
                  <TableHead>Started</TableHead>
                  <TableHead>Finished</TableHead>
                  <TableHead>Error</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {runs.map((run) => (
                  <TableRow key={run.id}>
                    <TableCell>
                      {KIND[run.kind]}
                      {run.rangeFrom ? (
                        <span className="block text-xs text-muted-foreground">
                          {run.rangeFrom} to {run.rangeTo}
                        </span>
                      ) : null}
                    </TableCell>
                    <TableCell>
                      <Badge variant={STATUS[run.status][1]}>{STATUS[run.status][0]}</Badge>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{run.rowCount ?? ""}</TableCell>
                    <TableCell className="whitespace-nowrap">{run.startedAt ? new Date(run.startedAt).toLocaleString() : ""}</TableCell>
                    <TableCell className="whitespace-nowrap">{run.finishedAt ? new Date(run.finishedAt).toLocaleString() : ""}</TableCell>
                    <TableCell className="max-w-72 text-destructive">{run.error ?? ""}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Panel>
        )}
      </section>

      {backfilling ? (
        <BackfillDialog
          onClose={() => setBackfilling(false)}
          onStart={async (range) => {
            await startRunFn({ data: { id: task.id, backfill: range } });
            setBackfilling(false);
            await router.invalidate();
          }}
        />
      ) : null}
      {deleting ? (
        <ConfirmDialog
          title={`Delete ${task.name}?`}
          confirmLabel="Delete"
          destructive
          pending={pending === "delete"}
          onClose={() => setDeleting(false)}
          onConfirm={() =>
            act("delete", async () => {
              await deleteTaskFn({ data: { id: task.id } });
              await navigate({ to: "/syncs" });
            })
          }
        >
          Its run history is deleted too.
        </ConfirmDialog>
      ) : null}
    </AppShell>
  );
}

function Detail({ term, children }: { term: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-muted-foreground">{term}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function BackfillDialog({
  onClose,
  onStart,
}: {
  onClose: () => void;
  onStart: (range: { from: string; to: string }) => Promise<void>;
}) {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <form
          className="space-y-4"
          onSubmit={async (event) => {
            event.preventDefault();
            setPending(true);
            setError(null);
            try {
              await onStart({ from, to });
            } catch (cause) {
              setError(cause instanceof Error ? cause.message : "Couldn't start it.");
              setPending(false);
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>Backfill</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">The tab is replaced with these dates' rows.</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="backfill-from">From</Label>
              <Input id="backfill-from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="backfill-to">To</Label>
              <Input id="backfill-to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
            </div>
          </div>
          {error ? (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" size="lg" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" size="lg" pending={pending} disabled={!from || !to || from > to}>
              Start backfill
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

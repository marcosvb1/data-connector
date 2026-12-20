import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { AppShell } from "@/client/components/AppShell";
import { Panel } from "@/client/components/blocks";
import { Choice } from "@/client/components/Choice";
import { EmptyState } from "@/client/components/EmptyState";
import { PageHeader } from "@/client/components/PageHeader";
import { Alert, AlertDescription } from "@/client/components/ui/alert";
import { Badge } from "@/client/components/ui/badge";
import { Button } from "@/client/components/ui/button";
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
import { SheetsAccess } from "@/client/components/SheetsAccess";
import { createTaskFn, getSpreadsheets, getSyncsPage } from "@/serverFunctions/syncs";

export const Route = createFileRoute("/syncs/")({
  loader: () => getSyncsPage(),
  head: () => ({ meta: [{ title: "Sheet syncs · Data Connector" }] }),
  component: SyncsPage,
});

export const SCHEDULES = [
  { value: "daily", label: "Daily" },
  { value: "hourly", label: "Hourly" },
];

function SyncsPage() {
  const { sheets, tasks, savedQueries } = Route.useLoaderData();
  const [creating, setCreating] = useState(false);
  const ready = sheets.state === "ready";

  return (
    <AppShell>
      <PageHeader
        title="Sheet syncs"
        actions={
          ready ? (
            <Button disabled={savedQueries.length === 0} onClick={() => setCreating(true)}>
              New sync
            </Button>
          ) : null
        }
      />
      <SheetsAccess sheets={sheets} />
      {ready && savedQueries.length === 0 ? (
        <Alert>
          <AlertDescription>
            Save a query on the <Link to="/query" className="underline underline-offset-4">Query</Link> page first.
          </AlertDescription>
        </Alert>
      ) : null}

      {tasks.length === 0 ? (
        <EmptyState title="No syncs yet" description="Create one and it will appear here." />
      ) : (
        <Panel padded={false}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Query</TableHead>
                <TableHead>Schedule</TableHead>
                <TableHead>State</TableHead>
                <TableHead>Next run</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {tasks.map((task) => (
                <TableRow key={task.id}>
                  <TableCell>
                    <Link to="/syncs/$id" params={{ id: task.id }} className="font-medium hover:underline">
                      {task.name}
                    </Link>
                  </TableCell>
                  <TableCell>{task.queryName ?? "—"}</TableCell>
                  <TableCell>{task.schedule === "daily" ? "Daily" : "Hourly"}</TableCell>
                  <TableCell>
                    <Badge variant={task.active ? "success" : "outline"}>{task.active ? "Active" : "Paused"}</Badge>
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-muted-foreground">
                    {task.active ? new Date(task.nextRunAt).toLocaleString() : "—"}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Panel>
      )}

      {creating ? <CreateDialog savedQueries={savedQueries} onClose={() => setCreating(false)} /> : null}
    </AppShell>
  );
}

function CreateDialog({
  savedQueries,
  onClose,
}: {
  savedQueries: { id: string; name: string }[];
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [queryId, setQueryId] = useState<string | null>(null);
  const [files, setFiles] = useState<{ id: string; name: string }[] | null>(null);
  const [filesError, setFilesError] = useState<string | null>(null);
  const [spreadsheetId, setSpreadsheetId] = useState("");
  const [tab, setTab] = useState("");
  const [schedule, setSchedule] = useState("daily");
  const [active, setActive] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [loading, setLoading] = useState(false);

  if (files === null && !loading && !filesError) {
    setLoading(true);
    void getSpreadsheets().then(
      (answer) => {
        setFiles(answer.files);
        setFilesError(answer.error);
        setLoading(false);
      },
      () => {
        setFilesError("Couldn't list your spreadsheets.");
        setLoading(false);
      },
    );
  }

  async function create() {
    setPending(true);
    setError(null);
    try {
      const picked = files?.find((f) => f.id === spreadsheetId);
      const task = await createTaskFn({
        data: {
          name,
          queryId: queryId ?? "",
          spreadsheetId,
          spreadsheetName: picked?.name ?? null,
          tab,
          schedule: schedule as "daily" | "hourly",
          active,
        },
      });
      await navigate({ to: "/syncs/$id", params: { id: task.id } });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn't create it.");
      setPending(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            void create();
          }}
        >
          <DialogHeader>
            <DialogTitle>New sync</DialogTitle>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="sync-name">Name</Label>
            <Input id="sync-name" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="sync-query">Saved query</Label>
            <Choice
              id="sync-query"
              testId="query-select"
              value={queryId}
              placeholder="Pick a query"
              items={savedQueries.map((q) => ({ value: q.id, label: q.name }))}
              onChange={setQueryId}
            />
          </div>
          {files && files.length > 0 ? (
            <div className="space-y-1.5">
              <Label htmlFor="sync-sheet">Spreadsheet</Label>
              <Choice
                id="sync-sheet"
                testId="spreadsheet-select"
                value={files.some((f) => f.id === spreadsheetId) ? spreadsheetId : null}
                placeholder="Pick a spreadsheet"
                items={files.map((f) => ({ value: f.id, label: f.name }))}
                onChange={setSpreadsheetId}
              />
            </div>
          ) : null}
          {filesError ? <p className="text-sm text-destructive">{filesError}</p> : null}
          <div className="space-y-1.5">
            <Label htmlFor="sync-sheet-id">Spreadsheet ID</Label>
            <Input id="sync-sheet-id" value={spreadsheetId} onChange={(e) => setSpreadsheetId(e.target.value.trim())} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="sync-tab">Tab</Label>
              <Input id="sync-tab" value={tab} onChange={(e) => setTab(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="sync-schedule">Schedule</Label>
              <Choice id="sync-schedule" testId="schedule-select" value={schedule} items={SCHEDULES} onChange={setSchedule} />
            </div>
          </div>
          <Label className="flex items-center gap-2 font-normal">
            <Switch checked={active} onCheckedChange={setActive} aria-label="Active" />
            Active
          </Label>
          <p className="text-sm text-muted-foreground">Each run replaces everything in the tab.</p>
          {error ? (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" size="lg" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" size="lg" pending={pending} disabled={!name.trim() || !queryId || !spreadsheetId || !tab.trim()}>
              Create sync
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

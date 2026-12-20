import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { AppShell } from "@/client/components/AppShell";
import { Panel } from "@/client/components/blocks";
import { Choice } from "@/client/components/Choice";
import { ConfirmDialog } from "@/client/components/ConfirmDialog";
import { CopyButton } from "@/client/components/CopyButton";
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
import {
  deleteHttpDestinationFn,
  getHttpPage,
  saveHttpDestinationFn,
} from "@/serverFunctions/http";

export const Route = createFileRoute("/http")({
  loader: () => getHttpPage(),
  head: () => ({ meta: [{ title: "HTTP requests · Data Connector" }] }),
  component: HttpPage,
});

const ALL_FORMS = "*";

type Destination = Awaited<
  ReturnType<typeof getHttpPage>
>["destinations"][number];

function HttpPage() {
  const { destinations, forms } = Route.useLoaderData();
  const router = useRouter();
  const [editing, setEditing] = useState<Destination | "new" | null>(null);
  const [removing, setRemoving] = useState<Destination | null>(null);
  const [pending, setPending] = useState(false);
  const formName = (id: string) =>
    id === ALL_FORMS
      ? "Every form"
      : (forms.find((f) => f.externalId === id)?.name ?? id);

  async function remove(destination: Destination) {
    setPending(true);
    try {
      await deleteHttpDestinationFn({ data: { id: destination.id } });
      setRemoving(null);
      await router.invalidate();
    } finally {
      setPending(false);
    }
  }

  return (
    <AppShell>
      <PageHeader
        title="HTTP requests"
        description="Each new Form Builder response is POSTed as JSON to an address of yours: n8n, Make, Zapier or your own API."
        actions={
          <Button onClick={() => setEditing("new")}>New destination</Button>
        }
      />

      {destinations.length === 0 ? (
        <EmptyState
          title="No HTTP destination yet"
          description="Add an address. Responses from then on are sent; earlier ones stay here."
        />
      ) : (
        <Panel padded={false}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Form</TableHead>
                <TableHead>Address</TableHead>
                <TableHead>State</TableHead>
                <TableHead>Sent</TableHead>
                <TableHead>Last sent</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {destinations.map((d) => (
                <TableRow key={d.id}>
                  <TableCell className="font-medium">
                    {formName(d.formId)}
                  </TableCell>
                  <TableCell
                    className="max-w-72 truncate text-muted-foreground"
                    title={d.url}
                  >
                    {d.url}
                  </TableCell>
                  <TableCell>
                    {d.lastError ? (
                      <Badge variant="destructive" title={d.lastError}>
                        Failing
                      </Badge>
                    ) : (
                      <Badge variant={d.active ? "success" : "outline"}>
                        {d.active ? "Active" : "Paused"}
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell>
                    {d.sent}
                    {d.failed > 0 ? (
                      <span className="text-muted-foreground">
                        {" "}
                        · {d.failed} failed
                      </span>
                    ) : null}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-muted-foreground">
                    {d.lastSentAt
                      ? new Date(d.lastSentAt).toLocaleString()
                      : "—"}
                  </TableCell>
                  <TableCell className="text-right whitespace-nowrap">
                    <CopyButton
                      value={d.secret}
                      successMessage="Signing secret copied"
                      label="Secret"
                      size="sm"
                      variant="ghost"
                    />
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setEditing(d)}
                    >
                      Edit
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setRemoving(d)}
                    >
                      Remove
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Panel>
      )}

      {destinations.some((d) => d.lastError) ? (
        <Alert variant="destructive">
          <AlertDescription>
            {destinations.find((d) => d.lastError)?.lastError}
          </AlertDescription>
        </Alert>
      ) : null}

      <div className="space-y-2 text-sm text-muted-foreground">
        <p>
          The body is{" "}
          <code>
            {
              "{ event, form: { id, title }, response: { id, submitted_at, email, name, score, ending, answers, tracking } }"
            }
          </code>
          , with <code>answers</code> by question and <code>tracking</code>{" "}
          holding the UTMs, click ids, referrer and landing page.
        </p>
        <p>
          Each request carries <code>x-signature-sha256</code>, the hex
          HMAC-SHA256 of the body with the destination's secret (Secret copies
          it). Any answer outside 2xx, or none in 10 seconds, counts as failed.
        </p>
      </div>

      {editing ? (
        <DestinationDialog
          destination={editing === "new" ? null : editing}
          forms={forms}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null);
            await router.invalidate();
          }}
        />
      ) : null}
      {removing ? (
        <ConfirmDialog
          title="Remove this destination?"
          confirmLabel="Remove"
          destructive
          pending={pending}
          onConfirm={() => void remove(removing)}
          onClose={() => setRemoving(null)}
        >
          New responses from {formName(removing.formId)} stop going to this
          address.
        </ConfirmDialog>
      ) : null}
    </AppShell>
  );
}

function DestinationDialog({
  destination,
  forms,
  onClose,
  onSaved,
}: {
  destination: Destination | null;
  forms: { externalId: string; name: string }[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [formId, setFormId] = useState(destination?.formId ?? ALL_FORMS);
  const [url, setUrl] = useState(destination?.url ?? "");
  const [active, setActive] = useState(destination?.active ?? true);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function save() {
    setPending(true);
    setError(null);
    try {
      await saveHttpDestinationFn({ data: { formId, url, active } });
      await onSaved();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn't save it.");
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
            void save();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {destination ? "Edit destination" : "New destination"}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="http-form">Form</Label>
            {destination ? (
              <p id="http-form" className="text-sm">
                {destination.formId === ALL_FORMS
                  ? "Every form"
                  : (forms.find((f) => f.externalId === destination.formId)
                      ?.name ?? destination.formId)}
              </p>
            ) : (
              <Choice
                id="http-form"
                testId="form-select"
                value={formId}
                items={[
                  { value: ALL_FORMS, label: "Every form" },
                  ...forms.map((f) => ({ value: f.externalId, label: f.name })),
                ]}
                onChange={setFormId}
              />
            )}
            <p className="text-xs text-muted-foreground">
              A form of its own wins over "Every form".
            </p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="http-url">Address</Label>
            <Input
              id="http-url"
              value={url}
              placeholder="https://n8n.example.com/webhook/…"
              onChange={(e) => setUrl(e.target.value)}
            />
          </div>
          <Label className="flex items-center gap-2 font-normal">
            <Switch
              checked={active}
              onCheckedChange={setActive}
              aria-label="Active"
            />
            Active
          </Label>
          {error ? (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" size="lg" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" size="lg" pending={pending} disabled={!url.trim()}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

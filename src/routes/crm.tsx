import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { AppShell } from "@/client/components/AppShell";
import { Panel } from "@/client/components/blocks";
import { Choice } from "@/client/components/Choice";
import { ConfirmDialog } from "@/client/components/ConfirmDialog";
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
import { deleteCrmDestinationFn, getCrmPage, saveCrmDestinationFn } from "@/serverFunctions/crm";

export const Route = createFileRoute("/crm")({
  loader: () => getCrmPage(),
  head: () => ({ meta: [{ title: "CRM · Data Connector" }] }),
  component: CrmPage,
});

const ALL_FORMS = "*";

type Destination = Awaited<ReturnType<typeof getCrmPage>>["destinations"][number];

function CrmPage() {
  const { destinations, forms, suggestedCrmUrl } = Route.useLoaderData();
  const router = useRouter();
  const [editing, setEditing] = useState<Destination | "new" | null>(null);
  const [removing, setRemoving] = useState<Destination | null>(null);
  const [pending, setPending] = useState(false);
  const formName = (id: string) =>
    id === ALL_FORMS ? "Every form" : (forms.find((f) => f.externalId === id)?.name ?? id);

  async function remove(destination: Destination) {
    setPending(true);
    try {
      await deleteCrmDestinationFn({ data: { id: destination.id } });
      setRemoving(null);
      await router.invalidate();
    } finally {
      setPending(false);
    }
  }

  return (
    <AppShell>
      <PageHeader
        title="Send to CRM"
        description="Each new Form Builder response goes to the OpenCRM's form collector, which files the person by email and keeps the answers on their Website activity."
        actions={<Button onClick={() => setEditing("new")}>New destination</Button>}
      />

      {destinations.length === 0 ? (
        <EmptyState
          title="No CRM destination yet"
          description="Add one with the CRM's tracking site id. Responses from then on are sent; earlier ones stay here."
        />
      ) : (
        <Panel padded={false}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Form</TableHead>
                <TableHead>CRM</TableHead>
                <TableHead>State</TableHead>
                <TableHead>Sent</TableHead>
                <TableHead>Last sent</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {destinations.map((d) => (
                <TableRow key={d.id}>
                  <TableCell className="font-medium">{formName(d.formId)}</TableCell>
                  <TableCell className="text-muted-foreground">
                    {new URL(d.crmUrl).host}
                    <div className="text-xs">as {d.pageHost}</div>
                  </TableCell>
                  <TableCell>
                    {d.lastError ? (
                      <Badge variant="destructive" title={d.lastError}>
                        Failing
                      </Badge>
                    ) : (
                      <Badge variant={d.active ? "success" : "outline"}>{d.active ? "Active" : "Paused"}</Badge>
                    )}
                  </TableCell>
                  <TableCell>
                    {d.sent}
                    {d.failed > 0 ? <span className="text-muted-foreground"> · {d.failed} failed</span> : null}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-muted-foreground">
                    {d.lastSentAt ? new Date(d.lastSentAt).toLocaleString() : "—"}
                  </TableCell>
                  <TableCell className="text-right whitespace-nowrap">
                    <Button variant="ghost" size="sm" onClick={() => setEditing(d)}>
                      Edit
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => setRemoving(d)}>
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

      <p className="text-sm text-muted-foreground">
        The CRM always answers the collector the same way, so "sent" means the response left here. If a sent response
        doesn't show on the contact, check in the CRM's tracking settings that the site isn't paused and that the host
        above is on its domain list.
      </p>

      {editing ? (
        <DestinationDialog
          destination={editing === "new" ? null : editing}
          forms={forms}
          suggestedCrmUrl={suggestedCrmUrl}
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
          New responses from {formName(removing.formId)} stop going to the CRM. What the CRM already has stays there.
        </ConfirmDialog>
      ) : null}
    </AppShell>
  );
}

function DestinationDialog({
  destination,
  forms,
  suggestedCrmUrl,
  onClose,
  onSaved,
}: {
  destination: Destination | null;
  forms: { externalId: string; name: string }[];
  suggestedCrmUrl: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [formId, setFormId] = useState(destination?.formId ?? ALL_FORMS);
  const [crmUrl, setCrmUrl] = useState(destination?.crmUrl ?? suggestedCrmUrl);
  const [siteId, setSiteId] = useState(destination?.siteId ?? "");
  const [pageHost, setPageHost] = useState(destination?.pageHost ?? "");
  const [active, setActive] = useState(destination?.active ?? true);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function save() {
    setPending(true);
    setError(null);
    try {
      await saveCrmDestinationFn({ data: { formId, crmUrl, siteId, pageHost, active } });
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
            <DialogTitle>{destination ? "Edit destination" : "New destination"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="crm-form">Form</Label>
            {destination ? (
              <p id="crm-form" className="text-sm">
                {destination.formId === ALL_FORMS
                  ? "Every form"
                  : (forms.find((f) => f.externalId === destination.formId)?.name ?? destination.formId)}
              </p>
            ) : (
              <Choice
                id="crm-form"
                testId="form-select"
                value={formId}
                items={[
                  { value: ALL_FORMS, label: "Every form" },
                  ...forms.map((f) => ({ value: f.externalId, label: f.name })),
                ]}
                onChange={setFormId}
              />
            )}
            <p className="text-xs text-muted-foreground">A form of its own wins over "Every form".</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="crm-url">CRM address</Label>
            <Input id="crm-url" value={crmUrl} placeholder="https://crm.example.com" onChange={(e) => setCrmUrl(e.target.value)} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="crm-site">Site id</Label>
              <Input id="crm-site" value={siteId} placeholder="cmp_…" onChange={(e) => setSiteId(e.target.value.trim())} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="crm-host">Host the CRM sees</Label>
              <Input id="crm-host" value={pageHost} placeholder="forms.example.com" onChange={(e) => setPageHost(e.target.value)} />
            </div>
          </div>
          <p className="text-sm text-muted-foreground">
            Both are in the CRM under Settings, Tracking: the site id, and a domain on its list.
          </p>
          <Label className="flex items-center gap-2 font-normal">
            <Switch checked={active} onCheckedChange={setActive} aria-label="Active" />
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
            <Button type="submit" size="lg" pending={pending} disabled={!crmUrl.trim() || !siteId || !pageHost.trim()}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

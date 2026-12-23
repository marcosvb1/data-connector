import { createFileRoute, useRouter } from "@tanstack/react-router";
import { Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { AppShell } from "@/client/components/AppShell";
import { BrandFilter, BrandSelect } from "@/client/components/brand";
import { Panel } from "@/client/components/blocks";
import { ConfirmDialog } from "@/client/components/ConfirmDialog";
import { EmptyState } from "@/client/components/EmptyState";
import { PageHeader } from "@/client/components/PageHeader";
import { Alert, AlertDescription } from "@/client/components/ui/alert";
import { Badge } from "@/client/components/ui/badge";
import { Button } from "@/client/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/client/components/ui/card";
import { CheckRow } from "@/client/components/CheckRow";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/client/components/ui/dialog";
import { Input } from "@/client/components/ui/input";
import { Label } from "@/client/components/ui/label";
import { Spinner } from "@/client/components/ui/spinner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/client/components/ui/table";
import {
  addAccounts,
  getAvailableAccounts,
  getSourcesPage,
  removeAccount,
  setAccountBrand,
} from "@/serverFunctions/sources";

export const Route = createFileRoute("/")({
  loader: () => getSourcesPage(),
  head: () => ({ meta: [{ title: "Sources · Data Connector" }] }),
  component: SourcesPage,
});

type Loaded = Awaited<ReturnType<typeof getSourcesPage>>;
type Source = Loaded["sources"][number];

const STATE_LABEL = { ready: "Ready", connect: "Connect", needs_setup: "Needs setup" } as const;

function SourcesPage() {
  const { sources, accounts } = Route.useLoaderData();
  const router = useRouter();
  const [adding, setAdding] = useState<Source | null>(null);
  const [removing, setRemoving] = useState<(typeof accounts)[number] | null>(null);
  const [pending, setPending] = useState(false);
  const [brandFilter, setBrandFilter] = useState<string | undefined>(undefined);
  const shown = accounts.filter((a) =>
    brandFilter === undefined ? true : brandFilter === "none" ? !a.brandId : a.brandId === brandFilter,
  );

  async function changeBrand(id: string, brand: string | null) {
    try {
      await setAccountBrand({ data: { id, brand } });
      await router.invalidate();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't save the company.");
    }
  }
  const nameOf = Object.fromEntries(sources.map((s) => [s.key, s.name]));

  return (
    <AppShell>
      <PageHeader title="Sources" />

      <section className="grid gap-4 sm:grid-cols-2">
        {sources.map((source) => (
          <Card key={source.key} data-testid={`source-${source.key}`}>
            <CardHeader>
              <div className="flex items-center justify-between gap-2">
                <CardTitle>{source.name}</CardTitle>
                <Badge
                  data-testid="source-status"
                  variant={source.state === "ready" ? "success" : source.state === "connect" ? "info" : "outline"}
                >
                  {STATE_LABEL[source.state]}
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="flex items-center justify-between gap-2">
              <span className="text-sm text-muted-foreground">
                {accounts.filter((a) => a.source === source.key).length} added
              </span>
              {source.state === "ready" ? (
                <Button size="sm" variant="outline" onClick={() => setAdding(source)}>
                  Add accounts
                </Button>
              ) : source.state === "connect" && source.connectUrl ? (
                <Button size="sm" render={<a href={source.connectUrl} />}>
                  Connect Google
                </Button>
              ) : (
                <span className="text-sm text-muted-foreground">Ask an admin to set it up.</span>
              )}
            </CardContent>
          </Card>
        ))}
      </section>

      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">Your accounts</h2>
          {accounts.length ? <BrandFilter value={brandFilter} onValueChange={setBrandFilter} /> : null}
        </div>
        {accounts.length === 0 ? (
          <EmptyState title="No accounts yet" description="Add one from a source above and it will appear here." />
        ) : shown.length === 0 ? (
          <EmptyState title="No accounts for this company" description="Pick another company, or set the company on an account." />
        ) : (
          <Panel padded={false}>
            <Table data-testid="accounts-table">
              <TableHeader>
                <TableRow>
                  <TableHead>Source</TableHead>
                  <TableHead>Account ID</TableHead>
                  <TableHead>Name</TableHead>
                  <TableHead>Empresa</TableHead>
                  <TableHead>Added</TableHead>
                  <TableHead className="w-12" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {shown.map((account) => (
                  <TableRow key={account.id}>
                    <TableCell>{nameOf[account.source]}</TableCell>
                    <TableCell className="font-mono text-xs break-all">{account.externalId}</TableCell>
                    <TableCell>{account.name}</TableCell>
                    <TableCell>
                      <BrandSelect
                        selectSize="sm"
                        wrapperClassName="w-48"
                        aria-label={`Empresa de ${account.name}`}
                        value={account.brandId}
                        onValueChange={(brand) => void changeBrand(account.id, brand)}
                      />
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-muted-foreground">
                      {new Date(account.createdAt).toLocaleDateString()}
                    </TableCell>
                    <TableCell>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={`Remove ${account.name}`}
                        onClick={() => setRemoving(account)}
                      >
                        <Trash2 />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Panel>
        )}
      </section>

      {adding ? (
        <AddAccountsDialog
          source={adding}
          onClose={() => setAdding(null)}
          onAdded={async () => {
            setAdding(null);
            await router.invalidate();
          }}
        />
      ) : null}

      {removing ? (
        <ConfirmDialog
          title={`Remove ${removing.name}?`}
          confirmLabel="Remove"
          destructive
          pending={pending}
          onClose={() => setRemoving(null)}
          onConfirm={async () => {
            setPending(true);
            try {
              await removeAccount({ data: { id: removing.id } });
              await router.invalidate();
              setRemoving(null);
            } catch (error) {
              toast.error(error instanceof Error ? error.message : "Couldn't remove it.");
            } finally {
              setPending(false);
            }
          }}
        >
          Saved queries that pick it will no longer include it.
        </ConfirmDialog>
      ) : null}
    </AppShell>
  );
}

type Found = { externalId: string; name: string; added: boolean };

/** Sources whose accounts are found at an address the member types. */
const ADDRESS: Partial<Record<string, { label: string; placeholder: string; button: string }>> = {
  shopify: { label: "Store address", placeholder: "your-store.myshopify.com", button: "Find store" },
  supabase: { label: "Project address", placeholder: "<project-ref>.supabase.co", button: "List tables" },
  kommo: { label: "Kommo address", placeholder: "<subdomain>.kommo.com", button: "Find account" },
};

function AddAccountsDialog({
  source,
  onClose,
  onAdded,
}: {
  source: Source;
  onClose: () => void;
  onAdded: () => Promise<void>;
}) {
  const address = ADDRESS[source.key];
  const [found, setFound] = useState<Found[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [host, setHost] = useState("");
  const [started, setStarted] = useState(false);

  async function load(typed?: string) {
    setLoading(true);
    setError(null);
    try {
      const result = await getAvailableAccounts({ data: { source: source.key, host: typed } });
      setFound(result.accounts);
      setError(result.error);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn't list the accounts.");
    } finally {
      setLoading(false);
    }
  }

  if (!address && !started) {
    setStarted(true);
    void load();
  }

  async function add() {
    setSaving(true);
    setError(null);
    try {
      await addAccounts({
        data: {
          source: source.key,
          accounts: (found ?? []).filter((a) => picked.has(a.externalId)).map(({ externalId, name }) => ({ externalId, name })),
        },
      });
      toast.success(picked.size === 1 ? "Account added" : `${picked.size} accounts added`);
      await onAdded();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn't add them.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add {source.name} accounts</DialogTitle>
        </DialogHeader>
        {address ? (
          <form
            className="flex items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void load(host);
            }}
          >
            <div className="flex-1 space-y-1.5">
              <Label htmlFor="source-host">{address.label}</Label>
              <Input
                id="source-host"
                placeholder={address.placeholder}
                value={host}
                onChange={(event) => setHost(event.target.value)}
              />
            </div>
            <Button type="submit" size="lg" variant="outline" pending={loading}>
              {address.button}
            </Button>
          </form>
        ) : null}
        {loading && !address ? (
          <div className="flex justify-center py-6">
            <Spinner />
          </div>
        ) : null}
        {error ? (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
        {found && found.length === 0 && !error ? (
          <p className="text-sm text-muted-foreground">This account has no {source.accountNoun}s to add.</p>
        ) : null}
        {found && found.length > 0 ? (
          <ul className="max-h-72 space-y-2 overflow-y-auto">
            {found.map((account) => {
              const label = account.name === account.externalId ? account.name : `${account.name} (${account.externalId})`;
              return (
                <li key={account.externalId} className="flex items-center justify-between gap-2">
                  <CheckRow
                    label={label}
                    disabled={account.added}
                    checked={account.added || picked.has(account.externalId)}
                    onChange={(checked) =>
                      setPicked((current) => {
                        const next = new Set(current);
                        if (checked) next.add(account.externalId);
                        else next.delete(account.externalId);
                        return next;
                      })
                    }
                  />
                  {account.added ? <span className="text-xs text-muted-foreground">Added</span> : null}
                </li>
              );
            })}
          </ul>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={picked.size === 0} pending={saving} onClick={add}>
            Add selected
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

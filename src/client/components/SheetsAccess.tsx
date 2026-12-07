import { EmptyState } from "@/client/components/EmptyState";
import { Button } from "@/client/components/ui/button";

/** What stands between the member and Google Sheets, if anything. */
export function SheetsAccess({
  sheets,
}: {
  sheets: { state: "ready" | "connect" | "needs_setup"; connectUrl: string | null };
}) {
  if (sheets.state === "ready") return null;
  return (
    <div data-testid="sheets-connect">
      {sheets.state === "connect" && sheets.connectUrl ? (
        <EmptyState
          title="Connect Google Sheets"
          description="Syncs write to spreadsheets in your Google account."
          action={<Button render={<a href={sheets.connectUrl} />}>Connect Google Sheets</Button>}
        />
      ) : (
        <EmptyState
          title="Google Sheets isn't set up"
          description="Ask an admin to set up Google Sheets on the Gateway."
        />
      )}
    </div>
  );
}

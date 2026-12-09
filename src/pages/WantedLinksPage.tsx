import { useSearchParams } from "react-router-dom";
import { BrokenSourcesTab } from "./wanted-links/BrokenSourcesTab";
import { WantedTargetsTab } from "./wanted-links/WantedTargetsTab";
import { parseLinksReportTab } from "./wanted-links/wanted-links-shared";

export function WantedLinksPage() {
  const [searchParams] = useSearchParams();
  const tab = parseLinksReportTab(searchParams.get("tab"));

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 pb-4 md:pb-8">
      {tab === "broken" ? <BrokenSourcesTab /> : <WantedTargetsTab />}
    </div>
  );
}

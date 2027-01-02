import { lazy, Suspense, useEffect, useState } from "react";
import { COLLECTOR_MCP_TOOLS } from "@collector/mcp/tools-catalog";
import { useAlerts } from "../components/alerts/AlertBusProvider";
import { errorMessage } from "../components/alerts/alert-store";
import { useI18n } from "../i18n";
import {
  buildMcpClientConfigJson,
  getMcpStdioCommand,
} from "../services/mcp-setup";

const MarkdownPre = lazy(async () => {
  const mod = await import("../components/content/MarkdownCodeBlock");
  return { default: mod.MarkdownPre };
});

const MCP_ERROR_ID = "mcp-error";

export function McpSettingsSection() {
  const alerts = useAlerts();
  const { t } = useI18n();
  const [command, setCommand] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const report = (err: unknown) => {
      if (!cancelled) {
        alerts.upsert(MCP_ERROR_ID, {
          tone: "danger",
          message: errorMessage(err),
        });
      }
    };
    getMcpStdioCommand()
      .then((mcpCommand) => {
        if (!cancelled) {
          setCommand(mcpCommand);
        }
      })
      .catch(report);
    return () => {
      cancelled = true;
      alerts.dismiss(MCP_ERROR_ID);
    };
  }, [alerts]);

  const configJson = buildMcpClientConfigJson({ command });

  return (
    <div className="max-w-2xl pb-4 md:pb-8">
      <section className="rounded-lg border border-black/10 dark:border-white/10 divide-y divide-black/10 dark:divide-white/10">
        <div className="p-4 space-y-2">
          <p className="font-medium">{t("settings.mcp.whyTitle")}</p>
          <p className="text-neutral-500 dark:text-neutral-400">
            {t("settings.mcp.whyBody")}
          </p>
        </div>

        <div className="p-4 space-y-2">
          <p className="font-medium">{t("settings.mcp.howTitle")}</p>
          <ol className="list-decimal list-inside text-neutral-500 dark:text-neutral-400 space-y-1">
            <li>{t("settings.mcp.howSteps.step1")}</li>
            <li>{t("settings.mcp.howSteps.step2")}</li>
            <li>{t("settings.mcp.howSteps.step3")}</li>
            <li>{t("settings.mcp.howSteps.step4")}</li>
          </ol>
        </div>

        <div className="p-4 space-y-3">
          <div>
            <p className="font-medium">{t("settings.mcp.configTitle")}</p>
            <p className="text-neutral-500 dark:text-neutral-400 mt-1">
              {t("settings.mcp.configSubtitle")}
            </p>
          </div>
          <Suspense fallback={null}>
            <MarkdownPre>
              <code className="language-json">{configJson}</code>
            </MarkdownPre>
          </Suspense>
        </div>

        <div className="p-4 space-y-3">
          <div>
            <p className="font-medium">{t("settings.mcp.toolsTitle")}</p>
            <p className="text-neutral-500 dark:text-neutral-400 mt-1">
              {t("settings.mcp.toolsSubtitle")}
            </p>
          </div>
          <div className="divide-y divide-black/10 dark:divide-white/10">
            {COLLECTOR_MCP_TOOLS.map((tool) => (
              <div key={tool.name} className="py-3 first:pt-0 last:pb-0">
                <p className="font-mono">{tool.name}</p>
                <p className="text-neutral-500 dark:text-neutral-400 mt-1">
                  {tool.description}
                </p>
                <details className="mt-2 text-neutral-500 dark:text-neutral-400">
                  <summary className="cursor-pointer text-indigo-600 dark:text-indigo-400 select-none">
                    {t("settings.mcp.paramsSummary")}
                  </summary>
                  <pre className="mt-2 rounded-lg border border-black/10 dark:border-white/10 bg-neutral-100/40 dark:bg-neutral-900/40 p-3 font-mono whitespace-pre-wrap">
                    {tool.params.length === 0
                      ? t("settings.mcp.noParams")
                      : tool.params
                          .map(
                            (param) =>
                              `${param.name}: ${param.typeLabel}${param.required ? " (required)" : " (optional)"}\n  ${param.description}`,
                          )
                          .join("\n\n")}
                  </pre>
                </details>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}

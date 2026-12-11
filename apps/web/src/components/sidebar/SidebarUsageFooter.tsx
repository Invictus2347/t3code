import { useAtomValue } from "@effect/atom-react";
import {
  collectLimitAccounts,
  collectLimitPools,
  displayLimitWindows,
} from "@t3tools/shared/usageLimits";
import { formatResetsIn } from "@t3tools/shared/usageLimitsCopy";
import { useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { useGT, useMessages } from "gt-react";
import { ChevronDownIcon, ChevronUpIcon, GaugeIcon } from "lucide-react";
import { useSyncExternalStore } from "react";

import { useHiddenNavigationEntries } from "../../hooks/useHiddenNavigationEntries";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { cn } from "../../lib/utils";
import { environmentPresentations } from "../../state/presentation";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { providerClients } from "../settings/providerDriverMeta";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { barColor } from "../usage/UsageLimits";

const EXPANDED_STORAGE_KEY = "t3code:sidebar-usage-expanded:v1";
/** The sidebar is narrow: the first windows of each provider, which are its tightest. */
const WINDOWS_PER_PROVIDER = 2;
const MINUTE_MS = 60_000;
const PRESSABLE_CLASS =
  "transition-colors duration-150 ease-out hover:bg-accent focus-visible:outline-2 focus-visible:outline-solid focus-visible:-outline-offset-2 focus-visible:outline-ring motion-reduce:duration-0";

function useMinuteClock(active: boolean): number {
  const subscribe = (onChange: () => void) => {
    if (!active) return () => {};
    const timer = setInterval(onChange, MINUTE_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") onChange();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  };
  return useSyncExternalStore(subscribe, () => Math.floor(Date.now() / MINUTE_MS) * MINUTE_MS);
}

/** Plan quota at a glance at the foot of the sidebar; quiet when no provider reports limits. */
export function SidebarUsageFooter() {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const [hiddenEntries] = useHiddenNavigationEntries();
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const [expanded, setExpanded] = useLocalStorage(EXPANDED_STORAGE_KEY, true, Schema.Boolean);
  const hidden = hiddenEntries.includes("usage");
  const now = useMinuteClock(!hidden && expanded);
  if (hidden) return null;

  const accounts = collectLimitAccounts(presentations);
  const pools = collectLimitPools(accounts, now).map((pool) => ({
    pool,
    label: providerClients.get(pool.driver)?.label ?? String(pool.driver),
    windows: displayLimitWindows(pool),
  }));
  const allWindows = pools.flatMap((entry) => entry.windows);
  if (allWindows.length === 0) return null;
  const tightest = Math.min(...allWindows.map((window) => window.remainingPercent));
  const rows = pools.flatMap(({ pool, label, windows }) =>
    windows.slice(0, WINDOWS_PER_PROVIDER).map((window, index) => ({
      pool,
      label,
      window,
      first: index === 0,
    })),
  );
  const openUsage = () => void navigate({ to: "/usage" });

  return (
    <section
      aria-label={gt`Plan usage`}
      data-expanded={expanded}
      className="flex min-w-0 flex-col gap-1 border-t border-sidebar-border px-2 py-1.5"
    >
      <div className="flex min-w-0 items-center gap-1">
        <button
          type="button"
          aria-label={gt`Open usage`}
          className={cn(
            "flex min-w-0 flex-1 items-center gap-1.5 rounded-sm px-1 py-0.5 text-xs text-muted-foreground",
            PRESSABLE_CLASS,
          )}
          onClick={openUsage}
        >
          <GaugeIcon aria-hidden className="size-3.5 shrink-0" />
          <span className="min-w-0 truncate">{gt`Plan usage`}</span>
          {expanded ? null : (
            <span
              data-summary
              className="ms-auto shrink-0 font-medium text-foreground tabular-nums"
            >
              {gt`${{ remaining: tightest }}% left`}
            </span>
          )}
        </button>
        <Button
          size="icon-micro"
          variant="ghost-muted"
          aria-expanded={expanded}
          aria-label={expanded ? gt`Collapse plan usage` : gt`Expand plan usage`}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? <ChevronDownIcon aria-hidden /> : <ChevronUpIcon aria-hidden />}
        </Button>
      </div>
      {expanded ? (
        <ul className="flex min-w-0 flex-col">
          {rows.map(({ pool, label, window, first }) => {
            const resetsIn = formatResetsIn(
              window.resets[0]?.member.window ?? window.members[0]!.window,
              now,
              m,
            );
            const remaining = window.remainingPercent;
            const summary = resetsIn
              ? gt`${{ provider: label }} ${{ window: window.label }}: ${{ remaining }}% left, ${{ resetsIn }}`
              : gt`${{ provider: label }} ${{ window: window.label }}: ${{ remaining }}% left`;
            return (
              <li key={`${pool.driver}:${window.kind}:${window.id}`} className="min-w-0">
                <SharedTooltipTrigger
                  render={
                    <button
                      type="button"
                      data-window={`${pool.driver}:${window.id}`}
                      aria-label={summary}
                      className={cn(
                        "grid w-full min-w-0 grid-cols-[1rem_minmax(0,4.5rem)_minmax(1.5rem,1fr)_2.25rem] items-center gap-1.5 rounded-sm px-1 py-0.5 text-left text-xs",
                        PRESSABLE_CLASS,
                      )}
                      onClick={openUsage}
                    />
                  }
                  label={resetsIn ? `${window.label} · ${resetsIn}` : window.label}
                >
                  <span className="flex size-4 items-center justify-center">
                    {first ? (
                      <ProviderInstanceIcon
                        driverKind={pool.driver}
                        displayName={label}
                        size="compact"
                      />
                    ) : null}
                  </span>
                  <span className="min-w-0 truncate text-muted-foreground">{window.label}</span>
                  <span aria-hidden className="relative h-1.5 min-w-0 rounded-full bg-muted">
                    {remaining > 0 ? (
                      <span
                        className="absolute inset-y-0 left-0 rounded-full"
                        style={{ width: `${remaining}%`, backgroundColor: barColor(pool.driver) }}
                      />
                    ) : null}
                  </span>
                  <span className="text-right font-medium text-foreground tabular-nums">
                    {remaining}%
                  </span>
                </SharedTooltipTrigger>
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}

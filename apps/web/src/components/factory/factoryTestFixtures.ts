import {
  type FactoryHandoffDraft,
  type FactoryKanbananaBoard,
  type FactoryKanbananaIssueSummary,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type ServerProviderModel,
} from "@t3tools/contracts";
import { createModelCapabilities } from "@t3tools/shared/model";

export function testModel(slug: string, efforts: ReadonlyArray<string>): ServerProviderModel {
  return {
    slug,
    name: slug,
    isCustom: false,
    capabilities: createModelCapabilities({
      optionDescriptors: [
        {
          id: "effort",
          label: "Effort",
          type: "select",
          options: efforts.map((id) => ({ id, label: id })),
        },
      ],
    }),
  };
}

export function testProvider(
  instanceId: string,
  models: ReadonlyArray<ServerProviderModel>,
  overrides: Partial<Pick<ServerProvider, "enabled" | "status" | "availability">> = {},
): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(instanceId),
    driver: ProviderDriverKind.make("codex"),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-12-01T00:00:00.000Z",
    models: [...models],
    slashCommands: [],
    skills: [],
    ...overrides,
  };
}

/** Every seat of the approved build lineup, available and ready. */
export function lineupProviders(): ReadonlyArray<ServerProvider> {
  return [
    testProvider("antigravity", [testModel("gemini-pro-orchestrator-neon", ["low", "high"])]),
    testProvider("claudeAgent", [
      testModel("claude-opus-5-5", ["low", "medium", "high"]),
      testModel("claude-fable-5-2", ["low", "medium", "high"]),
    ]),
    testProvider("codex-lean", [testModel("gpt-6.2-astra", ["low", "medium", "high"])]),
  ];
}

export function testIssue(
  identifier: string,
  overrides: Partial<FactoryKanbananaIssueSummary> = {},
): FactoryKanbananaIssueSummary {
  return {
    id: `id-${identifier}`,
    identifier,
    title: `Ticket ${identifier}`,
    stateName: "Todo",
    stateType: "unstarted",
    bucket: "backlog",
    blockerIdentifiers: [],
    assigneeName: null,
    latestComment: null,
    ...overrides,
  };
}

export function testBoard(overrides: Partial<FactoryKanbananaBoard> = {}): FactoryKanbananaBoard {
  return {
    reachable: true,
    teamName: "KAN",
    counts: { backlog: 1, blocked: 1, active: 1, review: 1, done: 1 },
    issues: [
      testIssue("KAN-7", {
        title: "Zero-MCP kb CLI wrapper and factory workflow skills",
        bucket: "done",
        stateName: "Done",
        stateType: "completed",
      }),
      testIssue("KAN-8", {
        title: "Server Kanbanana REST proxy and handoff-draft RPCs",
        bucket: "review",
        stateName: "In Review",
        stateType: "started",
      }),
      testIssue("KAN-9", {
        title: "Command palette factory launch, lean default reviewer, YOLO and strip",
        bucket: "active",
        stateName: "In Progress",
        stateType: "started",
        latestComment: {
          authorName: "critic-KAN-9",
          body: "Blocked count contrast fails in dark mode; switch the small red label to the destructive foreground token and re-run the contrast test.",
          createdAt: "2026-12-08T20:10:00.000Z",
        },
      }),
      testIssue("KAN-10", {
        title: "Build handoff confirmation dialog and slim Kanbanana right panel surface",
        bucket: "blocked",
        stateName: "Blocked",
        stateType: "backlog",
        blockerIdentifiers: ["KAN-9"],
        latestComment: {
          authorName: "program-pm",
          body: "Waiting on KAN-9 to land on demo.",
          createdAt: "2026-12-08T20:30:00.000Z",
        },
      }),
      testIssue("KAN-11", {
        title: "End-to-end smoke test for the factory pipeline",
        bucket: "backlog",
      }),
    ],
    ...overrides,
  };
}

export function testDraft(overrides: Partial<FactoryHandoffDraft> = {}): FactoryHandoffDraft {
  return {
    schemaVersion: 1,
    session: "S-20261207-t3-factory",
    createdAt: "2026-12-08T09:05:00-05:00",
    kanbananaUrl: "http://127.0.0.1:4477",
    kanbananaProjectName: "T3 Factory v1",
    tickets: [
      {
        draftKey: "01-kb-cli-and-factory-workflow-skills",
        title: "01: Zero-MCP kb CLI wrapper & Factory workflow skills",
        team: "engineering-ticket",
        repo: "/Users/example/projects/t3upgrade",
        branch: "tf/01-kb-cli-and-factory-skills",
        owns: ["scripts/kb", "scripts/install.sh", "skills/wayfinder-council/council/workflows/**"],
        blockedBy: [],
        eligible: true,
      },
      {
        draftKey: "04-t3-web-handoff-dialog-and-kanbanana-right-panel",
        title: "04: Build Handoff Confirmation Dialog & Slim Kanbanana ChatRightPanel Surface",
        team: "design-ticket",
        repo: "/Users/example/code/t3code",
        branch: "tf/04-web-handoff-and-kanban-panel",
        owns: [
          "apps/web/src/rightPanelStore.ts",
          "apps/web/src/components/chat/RightPanelSurfaceContent.tsx",
          "apps/web/src/components/factory/**",
        ],
        blockedBy: ["03-t3-web-command-palette-factory-and-council-strip"],
        eligible: false,
      },
    ],
    ...overrides,
  };
}

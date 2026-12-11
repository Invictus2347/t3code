import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  type EnvironmentId,
  type ModelSelection,
  PERSISTENT_AGENT_TEMPLATES,
  type PersistentAgentAccent,
  type PersistentAgentDetail,
  type PersistentAgentRecord,
  type PersistentAgentSprite,
  type PersistentAgentTemplate,
  type PersistentAgentTemplateId,
  type ProjectId,
  type ServerProvider,
  type ThreadId,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import type * as Cause from "effect/Cause";
import { T, useGT } from "gt-react";
import { useId, useState } from "react";

import { cn, newMessageId, newThreadId } from "~/lib/utils";
import {
  deriveProviderInstanceEntries,
  isProviderInstancePickerReady,
  type ProviderInstanceEntry,
} from "~/providerInstances";
import {
  agentCommands,
  agentDialogStateAtom,
  agentsGetAtom,
  type AgentDialogState,
  closeAgentDialog,
} from "~/state/agents";
import { useProjects } from "~/state/entities";
import { useEnvironmentProviders } from "~/state/environments";
import { useEnvironmentQuery } from "~/state/query";
import { threadEnvironment } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { buildThreadRouteParams } from "~/threadRoutes";
import { DEFAULT_INTERACTION_MODE } from "~/types";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import {
  type CouncilSeat,
  effortControlFor,
  resolveEffort,
  seatModelSelection,
} from "../council/councilLaunch";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { AGENT_SPRITE_META, AgentSprite, resolveAgentSprite } from "./AgentSprite";
import { AGENT_ACCENT_STYLES } from "./agentTemplates";

type CreateState = Extract<NonNullable<AgentDialogState>, { readonly mode: "create" }>;
type EditState = Extract<NonNullable<AgentDialogState>, { readonly mode: "edit" }>;

const EMPTY_PROVIDERS: ReadonlyArray<ServerProvider> = [];
const ACCENTS = Object.keys(AGENT_ACCENT_STYLES) as ReadonlyArray<PersistentAgentAccent>;
const NO_MODEL = "";
const DEFAULT_TEMPLATE = PERSISTENT_AGENT_TEMPLATES[0]!;
// Model-facing: the agent reads it as its first message, so it stays in English.
const DEFAULT_FIRST_INSTRUCTION =
  "Introduce yourself in a few lines, then review the current state of the projects you manage and propose the next items.";
/** Below `sm` each label sits above its control; from `sm` up they share a row. */
const ROW_LABEL_CLASS = "text-muted-foreground not-first:mt-2 sm:not-first:mt-0";

export function AgentEditorDialogHost() {
  const state = useAtomValue(agentDialogStateAtom);
  if (state === null) return null;
  return (
    <AgentEditorDialog
      key={
        state.mode === "edit"
          ? `edit:${state.environmentId}:${state.agentId}`
          : `create:${state.environmentId}`
      }
      state={state}
    />
  );
}

function AgentEditorDialog({ state }: { readonly state: NonNullable<AgentDialogState> }) {
  return state.mode === "create" ? (
    <CreateAgentDialog state={state} />
  ) : (
    <EditAgentDialog state={state} />
  );
}

interface AgentFormValues {
  readonly templateId: PersistentAgentTemplateId | null;
  readonly name: string;
  readonly role: string;
  readonly emoji: string;
  readonly sprite: PersistentAgentSprite;
  readonly accent: PersistentAgentAccent;
  readonly projectIds: ReadonlyArray<ProjectId>;
  readonly primaryProjectId: ProjectId | null;
  readonly seat: CouncilSeat | null;
  readonly isolateWorkersInWorktrees: boolean;
  readonly paused: boolean;
  readonly soul: string;
}

function seatKey(seat: Pick<CouncilSeat, "instanceId" | "model">): string {
  return `${seat.instanceId}\u0000${seat.model}`;
}

function seatFromSelection(selection: ModelSelection | null): CouncilSeat | null {
  if (selection === null) return null;
  const effort = selection.options?.find((option) => typeof option.value === "string");
  return {
    instanceId: selection.instanceId,
    model: selection.model,
    effort: typeof effort?.value === "string" ? effort.value : null,
  };
}

function sameSeat(a: CouncilSeat | null, b: CouncilSeat | null): boolean {
  if (a === null || b === null) return a === b;
  return seatKey(a) === seatKey(b) && a.effort === b.effort;
}

function findEntryModel(entries: ReadonlyArray<ProviderInstanceEntry>, seat: CouncilSeat) {
  return entries
    .find((entry) => entry.instanceId === seat.instanceId)
    ?.models.find((model) => model.slug === seat.model);
}

function selectionForSeat(
  entries: ReadonlyArray<ProviderInstanceEntry>,
  seat: CouncilSeat | null,
): ModelSelection | null {
  return seat === null
    ? null
    : seatModelSelection(seat, effortControlFor(findEntryModel(entries, seat)));
}

/** The first chat runs on the chosen model, or else the first ready one. */
function firstChatSelection(
  entries: ReadonlyArray<ProviderInstanceEntry>,
  seat: CouncilSeat | null,
): ModelSelection | null {
  if (seat !== null) return selectionForSeat(entries, seat);
  for (const entry of entries) {
    const model = entry.models.find((candidate) => candidate.isLegacy !== true);
    if (model !== undefined) {
      return seatModelSelection(
        { instanceId: entry.instanceId, model: model.slug, effort: null },
        effortControlFor(model),
      );
    }
  }
  return null;
}

function failureMessage(result: { readonly cause: Cause.Cause<unknown> }, fallback: string) {
  const failure = squashAtomCommandFailure(result);
  return failure instanceof Error ? failure.message : fallback;
}

function useReadyProviderEntries(environmentId: EnvironmentId) {
  const providers = useEnvironmentProviders().get(environmentId) ?? EMPTY_PROVIDERS;
  return deriveProviderInstanceEntries(providers).filter(isProviderInstancePickerReady);
}

interface LaunchProgress {
  readonly agent: PersistentAgentRecord;
  readonly threadId: ThreadId | null;
  readonly attached: boolean;
}

function CreateAgentDialog({ state }: { readonly state: CreateState }) {
  const gt = useGT();
  const navigate = useNavigate();
  const entries = useReadyProviderEntries(state.environmentId);
  const createAgent = useAtomCommand(agentCommands.create, { reportFailure: false });
  const createThread = useOrchestrationCommand(threadEnvironment.create, { reportFailure: false });
  const attachThread = useAtomCommand(agentCommands.attachThread, { reportFailure: false });
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const initialProjectId = state.initialProjectId ?? null;
  const [values, setValues] = useState<AgentFormValues>({
    templateId: DEFAULT_TEMPLATE.id,
    name: DEFAULT_TEMPLATE.defaultName,
    role: DEFAULT_TEMPLATE.defaultRole,
    emoji: DEFAULT_TEMPLATE.emoji,
    sprite: DEFAULT_TEMPLATE.sprite,
    accent: DEFAULT_TEMPLATE.accent,
    projectIds: initialProjectId === null ? [] : [initialProjectId],
    primaryProjectId: initialProjectId,
    seat: null,
    isolateWorkersInWorktrees: true,
    paused: false,
    soul: DEFAULT_TEMPLATE.starterSoul,
  });
  const [startChat, setStartChat] = useState(true);
  const [firstInstruction, setFirstInstruction] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<LaunchProgress | null>(null);
  const startChatHintId = useId();

  const pickTemplate = (template: PersistentAgentTemplate) =>
    setValues((current) => {
      const previous = PERSISTENT_AGENT_TEMPLATES.find((t) => t.id === current.templateId);
      const keepName = current.name.trim().length > 0 && current.name !== previous?.defaultName;
      return {
        ...current,
        templateId: template.id,
        name: keepName ? current.name : template.defaultName,
        role: template.defaultRole,
        emoji: template.emoji,
        sprite: template.sprite,
        accent: template.accent,
        soul: template.starterSoul,
      };
    });

  const canSave = !saving && (progress !== null || values.name.trim().length > 0);

  const submit = async () => {
    if (!canSave) return;
    setSaving(true);
    setError(null);
    const defaultModelSelection = selectionForSeat(entries, values.seat);
    let current = progress;
    if (current === null) {
      const result = await createAgent({
        environmentId: state.environmentId,
        input: {
          name: values.name.trim(),
          role: values.role.trim(),
          ...(values.templateId === null ? {} : { templateId: values.templateId }),
          avatar: { emoji: values.emoji, accent: values.accent, sprite: values.sprite },
          projectIds: values.projectIds,
          primaryProjectId: values.primaryProjectId,
          defaultModelSelection,
          isolateWorkersInWorktrees: values.isolateWorkersInWorktrees,
          soul: values.soul,
        },
      });
      if (result._tag === "Failure") {
        setError(failureMessage(result, gt`Could not create the agent.`));
        setSaving(false);
        return;
      }
      const { agent } = result.value;
      const projectId = agent.primaryProjectId ?? agent.projectIds[0] ?? null;
      const modelSelection = firstChatSelection(entries, values.seat);
      if (!startChat || projectId === null || modelSelection === null) {
        closeAgentDialog();
        return;
      }
      current = { agent, threadId: null, attached: false };
      setProgress(current);
    }

    const { agent } = current;
    const projectId = agent.primaryProjectId ?? agent.projectIds[0] ?? null;
    const modelSelection = firstChatSelection(entries, values.seat);
    if (projectId === null || modelSelection === null) {
      closeAgentDialog();
      return;
    }

    let threadId = current.threadId;
    if (threadId === null) {
      const candidateThreadId = newThreadId();
      const createdThread = await createThread({
        environmentId: state.environmentId,
        input: {
          threadId: candidateThreadId,
          projectId,
          title: agent.name,
          modelSelection,
          runtimeMode: agent.runtimeMode,
          interactionMode: DEFAULT_INTERACTION_MODE,
          branch: null,
          worktreePath: null,
        },
      });
      if (createdThread._tag === "Failure") {
        setError(
          gt`The agent was created, but its first chat could not be created: ${{ reason: failureMessage(createdThread, gt`unknown error`) }}`,
        );
        setSaving(false);
        return;
      }
      threadId = candidateThreadId;
      current = { agent, threadId, attached: false };
      setProgress(current);
    }

    if (!current.attached) {
      const attached = await attachThread({
        environmentId: state.environmentId,
        input: { agentId: agent.id, threadId, setPrimary: true },
      });
      if (attached._tag === "Failure") {
        setError(
          gt`The agent and chat were created, but the chat could not be attached: ${{ reason: failureMessage(attached, gt`unknown error`) }}`,
        );
        setSaving(false);
        return;
      }
      current = { agent, threadId, attached: true };
      setProgress(current);
    }

    const started = await startTurn({
      environmentId: state.environmentId,
      input: {
        threadId,
        message: {
          messageId: newMessageId(),
          role: "user",
          attachments: [],
          text: firstInstruction.trim() || DEFAULT_FIRST_INSTRUCTION,
        },
        modelSelection,
        runtimeMode: agent.runtimeMode,
        interactionMode: DEFAULT_INTERACTION_MODE,
        createdAt: new Date().toISOString(),
      },
    });
    if (started._tag === "Failure") {
      setError(
        gt`The agent's chat is ready, but its first instruction could not start: ${{ reason: failureMessage(started, gt`unknown error`) }}`,
      );
      setSaving(false);
      return;
    }
    closeAgentDialog();
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(state.environmentId, threadId)),
    });
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) closeAgentDialog();
      }}
    >
      <DialogPopup className="max-w-xl">
        <DialogHeader>
          <DialogTitle>
            <T>New project manager agent</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              A persistent agent keeps its own memory and work list, manages the projects you give
              it, and hands code changes to worker threads.
            </T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap gap-1.5" role="group" aria-label={gt`Template`}>
              {PERSISTENT_AGENT_TEMPLATES.map((template) => (
                <Button
                  key={template.id}
                  size="xs"
                  variant={values.templateId === template.id ? "secondary" : "outline"}
                  aria-pressed={values.templateId === template.id}
                  onClick={() => pickTemplate(template)}
                >
                  <AgentSprite sprite={template.sprite} size={16} />
                  {template.label}
                </Button>
              ))}
            </div>
            <AgentFields
              environmentId={state.environmentId}
              entries={entries}
              values={values}
              onChange={setValues}
            />
            <div className="flex flex-col gap-2">
              <label className="flex items-start gap-3">
                <Switch
                  size="sm"
                  className="mt-0.5"
                  checked={startChat}
                  aria-label={gt`Start chat right away`}
                  aria-describedby={startChatHintId}
                  onCheckedChange={setStartChat}
                />
                <span className="flex min-w-0 flex-col gap-0.5 text-sm">
                  <span className="font-medium">
                    <T>Start chat right away</T>
                  </span>
                  <span id={startChatHintId} className="text-xs text-muted-foreground">
                    <T>
                      Opens the agent's chat in its primary project with this first instruction.
                    </T>
                  </span>
                </span>
              </label>
              {startChat ? (
                <Textarea
                  aria-label={gt`First instruction`}
                  placeholder={gt`First instruction (optional)`}
                  value={firstInstruction}
                  rows={2}
                  onChange={(event) => setFirstInstruction(event.currentTarget.value)}
                />
              ) : null}
            </div>
            {error !== null ? (
              <p role="alert" className="text-xs text-destructive-foreground">
                {error}
              </p>
            ) : null}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="ghost" disabled={saving} onClick={closeAgentDialog}>
            {progress !== null ? <T>Close</T> : <T>Cancel</T>}
          </Button>
          <Button disabled={!canSave} onClick={() => void submit()}>
            {progress !== null ? (
              saving ? (
                <T>Retrying…</T>
              ) : (
                <T>Retry</T>
              )
            ) : saving ? (
              <T>Creating…</T>
            ) : (
              <T>Create agent</T>
            )}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function EditAgentDialog({ state }: { readonly state: EditState }) {
  const gt = useGT();
  const query = useEnvironmentQuery(
    agentsGetAtom({ environmentId: state.environmentId, input: { agentId: state.agentId } }),
  );
  const detail = query.data;
  if (detail !== null) {
    return (
      <EditAgentForm
        key={`${detail.agent.id}:${detail.agent.updatedAt}`}
        environmentId={state.environmentId}
        detail={detail}
      />
    );
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) closeAgentDialog();
      }}
    >
      <DialogPopup className="max-w-xl">
        <DialogHeader>
          <DialogTitle>
            <T>Edit agent</T>
          </DialogTitle>
          <DialogDescription>
            {query.error !== null ? query.error : gt`Loading the agent…`}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="ghost" onClick={closeAgentDialog}>
            <T>Close</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function EditAgentForm({
  environmentId,
  detail,
}: {
  readonly environmentId: EnvironmentId;
  readonly detail: PersistentAgentDetail;
}) {
  const gt = useGT();
  const { agent } = detail;
  const entries = useReadyProviderEntries(environmentId);
  const updateAgent = useAtomCommand(agentCommands.update, { reportFailure: false });
  const writeSoul = useAtomCommand(agentCommands.writeSoul, { reportFailure: false });
  const deleteAgent = useAtomCommand(agentCommands.delete, { reportFailure: false });
  const [values, setValues] = useState<AgentFormValues>({
    templateId: null,
    name: agent.name,
    role: agent.role,
    emoji: agent.avatar.emoji,
    sprite: resolveAgentSprite(agent.avatar),
    accent: agent.avatar.accent,
    projectIds: agent.projectIds,
    primaryProjectId: agent.primaryProjectId,
    seat: seatFromSelection(agent.defaultModelSelection),
    isolateWorkersInWorktrees: agent.isolateWorkersInWorktrees,
    paused: agent.paused,
    soul: detail.soul,
  });
  const [saving, setSaving] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pausedHintId = useId();
  const canSave = !saving && values.name.trim().length > 0;

  const save = async () => {
    if (!canSave) return;
    setSaving(true);
    setError(null);
    const updated = await updateAgent({
      environmentId,
      input: {
        agentId: agent.id,
        name: values.name.trim(),
        role: values.role.trim(),
        avatar: { emoji: values.emoji, accent: values.accent, sprite: values.sprite },
        projectIds: values.projectIds,
        primaryProjectId: values.primaryProjectId,
        // An untouched model keeps its saved options, even before the provider list loads.
        defaultModelSelection: sameSeat(values.seat, seatFromSelection(agent.defaultModelSelection))
          ? agent.defaultModelSelection
          : selectionForSeat(entries, values.seat),
        isolateWorkersInWorktrees: values.isolateWorkersInWorktrees,
        paused: values.paused,
      },
    });
    if (updated._tag === "Failure") {
      setError(failureMessage(updated, gt`Could not save the agent.`));
      setSaving(false);
      return;
    }
    if (values.soul !== detail.soul) {
      const written = await writeSoul({
        environmentId,
        input: { agentId: agent.id, soul: values.soul },
      });
      if (written._tag === "Failure") {
        setError(failureMessage(written, gt`Could not save SOUL.md.`));
        setSaving(false);
        return;
      }
    }
    closeAgentDialog();
  };

  const remove = async () => {
    setSaving(true);
    setError(null);
    const removed = await deleteAgent({ environmentId, input: { agentId: agent.id } });
    if (removed._tag === "Failure") {
      setError(failureMessage(removed, gt`Could not delete the agent.`));
      setConfirmingDelete(false);
      setSaving(false);
      return;
    }
    closeAgentDialog();
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) closeAgentDialog();
      }}
    >
      <DialogPopup className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{gt`Edit ${{ name: agent.name }}`}</DialogTitle>
          <DialogDescription>
            <T>
              Changes apply to the agent's next turn. Its memory and work list stay as they are.
            </T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-4">
            <AgentFields
              environmentId={environmentId}
              entries={entries}
              values={values}
              onChange={setValues}
            />
            <label className="flex items-start gap-3">
              <Switch
                size="sm"
                className="mt-0.5"
                checked={values.paused}
                aria-label={gt`Paused`}
                aria-describedby={pausedHintId}
                onCheckedChange={(paused) => setValues((current) => ({ ...current, paused }))}
              />
              <span className="flex min-w-0 flex-col gap-0.5 text-sm">
                <span className="font-medium">
                  <T>Paused</T>
                </span>
                <span id={pausedHintId} className="text-xs text-muted-foreground">
                  <T>A paused agent takes no scheduled or automatic work until you resume it.</T>
                </span>
              </span>
            </label>
            {error !== null ? (
              <p role="alert" className="text-xs text-destructive-foreground">
                {error}
              </p>
            ) : null}
          </div>
        </DialogPanel>
        <DialogFooter>
          <div className="me-auto">
            <Button
              variant="ghost-destructive"
              disabled={saving}
              onClick={() => setConfirmingDelete(true)}
            >
              <T>Delete agent</T>
            </Button>
          </div>
          <Button variant="ghost" disabled={saving} onClick={closeAgentDialog}>
            <T>Cancel</T>
          </Button>
          <Button disabled={!canSave} onClick={() => void save()}>
            {saving ? <T>Saving…</T> : <T>Save</T>}
          </Button>
        </DialogFooter>
      </DialogPopup>
      <AlertDialog
        open={confirmingDelete}
        onOpenChange={(open) => {
          if (!open && !saving) setConfirmingDelete(false);
        }}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>{gt`Delete ${{ name: agent.name }}?`}</AlertDialogTitle>
            <AlertDialogDescription>
              <T>
                Its SOUL.md, memory and work list are removed. Its chats and worker threads stay in
                your thread list.
              </T>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose
              disabled={saving}
              render={<Button variant="outline" disabled={saving} />}
            >
              <T>Keep agent</T>
            </AlertDialogClose>
            <Button variant="destructive" disabled={saving} onClick={() => void remove()}>
              <T>Delete agent</T>
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </Dialog>
  );
}

function AgentFields({
  environmentId,
  entries,
  values,
  onChange,
}: {
  readonly environmentId: EnvironmentId;
  readonly entries: ReadonlyArray<ProviderInstanceEntry>;
  readonly values: AgentFormValues;
  readonly onChange: (update: (current: AgentFormValues) => AgentFormValues) => void;
}) {
  const gt = useGT();
  const projects = useProjects().filter((project) => project.environmentId === environmentId);
  const isolateHintId = useId();
  const set = (patch: Partial<AgentFormValues>) =>
    onChange((current) => ({ ...current, ...patch }));
  const accentNames: Record<PersistentAgentAccent, string> = {
    slate: gt`Slate`,
    blue: gt`Blue`,
    emerald: gt`Emerald`,
    amber: gt`Amber`,
    violet: gt`Violet`,
    rose: gt`Rose`,
  };
  const spriteLabels: Record<PersistentAgentSprite, string> = {
    kevin: gt`Kevin`,
    spartan: gt`Spartan`,
    terminal: gt`Terminal`,
    droplet: gt`Droplet`,
    ember: gt`Ember`,
    owl: gt`Owl`,
    sprout: gt`Sprout`,
    stack: gt`Stack`,
    nullbot: gt`Nullbot`,
  };
  const toggleProject = (projectId: ProjectId, checked: boolean) =>
    onChange((current) => {
      const projectIds = checked
        ? [...current.projectIds.filter((id) => id !== projectId), projectId]
        : current.projectIds.filter((id) => id !== projectId);
      const primaryProjectId =
        current.primaryProjectId !== null && projectIds.includes(current.primaryProjectId)
          ? current.primaryProjectId
          : (projectIds[0] ?? null);
      return { ...current, projectIds, primaryProjectId };
    });
  const selectedProjects = projects.filter((project) => values.projectIds.includes(project.id));

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col items-center gap-1.5 rounded-xl border border-border bg-card/60 px-4 py-3 text-center">
        <span
          aria-hidden
          className={cn(
            "flex size-16 items-center justify-center rounded-2xl border border-border/80 shadow-xs",
            AGENT_ACCENT_STYLES[values.accent].tile,
          )}
        >
          <AgentSprite
            sprite={values.sprite}
            size={48}
            activity={values.paused ? "detached" : "idle"}
          />
        </span>
        <span className="max-w-full truncate text-sm font-semibold">
          {values.name.trim() || gt`New Agent`}
        </span>
        {values.role.trim() ? (
          <span className="max-w-full truncate text-xs text-muted-foreground">
            {values.role.trim()}
          </span>
        ) : null}
      </div>
      <div className="grid grid-cols-1 gap-x-3 gap-y-1 text-sm sm:grid-cols-[7rem_minmax(0,1fr)] sm:items-center sm:gap-y-2">
        <span className={ROW_LABEL_CLASS}>
          <T>Name</T>
        </span>
        <Input
          size="sm"
          aria-label={gt`Name`}
          value={values.name}
          onChange={(event) => set({ name: event.currentTarget.value })}
        />
        <span className={ROW_LABEL_CLASS}>
          <T>Role</T>
        </span>
        <Input
          size="sm"
          aria-label={gt`Role`}
          placeholder={gt`What this agent is responsible for`}
          value={values.role}
          onChange={(event) => set({ role: event.currentTarget.value })}
        />
        <span className={ROW_LABEL_CLASS}>
          <T>Character</T>
        </span>
        <div className="flex min-w-0 flex-col gap-2">
          <div className="grid grid-cols-3 gap-1.5" role="group" aria-label={gt`Character sprite`}>
            {AGENT_SPRITE_META.map((item) => {
              const selected = values.sprite === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => set({ sprite: item.id, emoji: item.fallbackEmoji })}
                  className={cn(
                    "flex min-w-0 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border border-border bg-card/50 px-1.5 py-2 text-center text-xs font-medium text-foreground outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                    selected && "border-primary bg-secondary ring-1 ring-inset ring-primary/50",
                  )}
                >
                  <AgentSprite sprite={item.id} size={28} />
                  <span className="w-full truncate">{spriteLabels[item.id]}</span>
                </button>
              );
            })}
          </div>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label={gt`Accent`}>
            {ACCENTS.map((accent) => (
              <button
                key={accent}
                type="button"
                aria-pressed={values.accent === accent}
                aria-label={accentNames[accent]}
                onClick={() => set({ accent })}
                className={cn(
                  "flex size-7 items-center justify-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                  AGENT_ACCENT_STYLES[accent].tile,
                  values.accent === accent && [
                    "ring-2 ring-inset",
                    AGENT_ACCENT_STYLES[accent].ring,
                  ],
                )}
              >
                <AgentSprite sprite={values.sprite} size={18} />
              </button>
            ))}
          </div>
        </div>
        <span className={ROW_LABEL_CLASS}>
          <T>Projects</T>
        </span>
        {projects.length === 0 ? (
          <span className="text-xs text-muted-foreground">
            <T>No projects in this environment yet.</T>
          </span>
        ) : (
          <div
            className="flex min-w-0 flex-col gap-1"
            role="group"
            aria-label={gt`Managed projects`}
          >
            {projects.map((project) => (
              <label key={project.id} className="flex min-w-0 items-center gap-2">
                <Checkbox
                  checked={values.projectIds.includes(project.id)}
                  onCheckedChange={(checked) => toggleProject(project.id, checked === true)}
                  aria-label={project.title}
                />
                <span className="truncate">{project.title}</span>
              </label>
            ))}
          </div>
        )}
        {selectedProjects.length > 1 ? (
          <>
            <span className={ROW_LABEL_CLASS}>
              <T>Primary project</T>
            </span>
            <Select
              value={values.primaryProjectId ?? ""}
              onValueChange={(value) => {
                if (typeof value !== "string") return;
                const picked = selectedProjects.find((project) => project.id === value);
                if (picked !== undefined) set({ primaryProjectId: picked.id });
              }}
            >
              <SelectTrigger size="sm" className="min-w-0" aria-label={gt`Primary project`}>
                <SelectValue>
                  {(value: string) =>
                    selectedProjects.find((project) => project.id === value)?.title ?? value
                  }
                </SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {selectedProjects.map((project) => (
                  <SelectItem key={project.id} value={project.id}>
                    {project.title}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </>
        ) : null}
        <span className={ROW_LABEL_CLASS}>
          <T>Default model</T>
        </span>
        <ModelPicker entries={entries} seat={values.seat} onChange={(seat) => set({ seat })} />
      </div>
      <label className="flex items-start gap-3">
        <Switch
          size="sm"
          className="mt-0.5"
          checked={values.isolateWorkersInWorktrees}
          aria-label={gt`Isolate workers in git worktrees`}
          aria-describedby={isolateHintId}
          onCheckedChange={(isolateWorkersInWorktrees) => set({ isolateWorkersInWorktrees })}
        />
        <span className="flex min-w-0 flex-col gap-0.5 text-sm">
          <span className="font-medium">
            <T>Isolate workers in git worktrees</T>
          </span>
          <span id={isolateHintId} className="text-xs text-muted-foreground">
            <T>Each worker thread edits its own checkout, so parallel work never collides.</T>
          </span>
        </span>
      </label>
      <div className="flex flex-col gap-1 text-sm">
        <span className="text-muted-foreground">
          <T>SOUL.md</T>
        </span>
        <Textarea
          aria-label={gt`SOUL.md`}
          value={values.soul}
          rows={8}
          onChange={(event) => set({ soul: event.currentTarget.value })}
        />
      </div>
    </div>
  );
}

function ModelPicker({
  entries,
  seat,
  onChange,
}: {
  readonly entries: ReadonlyArray<ProviderInstanceEntry>;
  readonly seat: CouncilSeat | null;
  readonly onChange: (seat: CouncilSeat | null) => void;
}) {
  const gt = useGT();
  const entry =
    seat === null
      ? undefined
      : entries.find((candidate) => candidate.instanceId === seat.instanceId);
  const model = entry?.models.find((candidate) => candidate.slug === seat?.model);
  const effort = effortControlFor(model);
  const options = entries.flatMap((candidate) =>
    candidate.models
      .filter((option) => option.isLegacy !== true)
      .map((option) => ({ entry: candidate, model: option })),
  );
  return (
    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
      <Select
        value={seat === null ? NO_MODEL : seatKey(seat)}
        onValueChange={(value) => {
          if (typeof value !== "string") return;
          if (value === NO_MODEL) {
            onChange(null);
            return;
          }
          const picked = options.find(
            (option) =>
              seatKey({ instanceId: option.entry.instanceId, model: option.model.slug }) === value,
          );
          if (picked === undefined) return;
          onChange({
            instanceId: picked.entry.instanceId,
            model: picked.model.slug,
            effort: resolveEffort(effortControlFor(picked.model), seat?.effort ?? null),
          });
        }}
      >
        <SelectTrigger size="sm" className="min-w-0 grow basis-48" aria-label={gt`Default model`}>
          <SelectValue>
            {() => (
              <span className="flex min-w-0 items-center gap-1.5">
                {entry ? (
                  <ProviderInstanceIcon
                    driverKind={entry.driverKind}
                    displayName={entry.displayName}
                    accentColor={entry.accentColor}
                    size="compact"
                  />
                ) : null}
                <span className="truncate">
                  {seat === null
                    ? gt`First available model`
                    : model
                      ? (model.shortName ?? model.name)
                      : gt`${{ model: seat.model }} (unavailable)`}
                </span>
              </span>
            )}
          </SelectValue>
        </SelectTrigger>
        <SelectPopup>
          <SelectItem value={NO_MODEL}>{gt`First available model`}</SelectItem>
          {options.map((option) => (
            <SelectItem
              key={seatKey({ instanceId: option.entry.instanceId, model: option.model.slug })}
              value={seatKey({ instanceId: option.entry.instanceId, model: option.model.slug })}
            >
              <span className="flex items-center gap-1.5">
                <ProviderInstanceIcon
                  driverKind={option.entry.driverKind}
                  displayName={option.entry.displayName}
                  accentColor={option.entry.accentColor}
                  size="compact"
                />
                {option.model.name}
              </span>
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
      {seat !== null && effort !== null ? (
        <Select
          value={resolveEffort(effort, seat.effort) ?? ""}
          onValueChange={(value) => {
            if (typeof value !== "string") return;
            onChange({ ...seat, effort: value });
          }}
        >
          <SelectTrigger size="sm" className="w-28 shrink-0" aria-label={gt`Effort`}>
            <SelectValue>
              {(value: string) =>
                effort.choices.find((choice) => choice.id === value)?.label ?? value
              }
            </SelectValue>
          </SelectTrigger>
          <SelectPopup>
            {effort.choices.map((choice) => (
              <SelectItem key={choice.id} value={choice.id}>
                {choice.label}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      ) : null}
    </div>
  );
}

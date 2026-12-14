import type { LocalModelInstallEvent } from "@lares/contracts";
import { OPENAI_COMPATIBLE_PROVIDER_ID } from "@lares/contracts";
import { MODEL_CATALOG } from "@lares/hardware/catalog";
import { planInstalled } from "@lares/hardware/installed";
import { recommendModels } from "@lares/hardware/recommend";
import { stepDownFits } from "@lares/hardware/speed-check";
import {
  Button,
  Disclosure,
  FieldLabel,
  OptionSelect,
  Progress,
  RadioGroup,
  RadioGroupItem,
  Spinner,
} from "@lares/ui-web";
import { Trans, useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { Notice } from "../../components/Notice";
import { analyticsSurface } from "../../lib/platform/desktop";
import { rpc } from "../../lib/query/rpc";
import { errorText } from "../../lib/query/user-error";
import type { DescribedMachine, GraphicsKind, ModelFit } from "./local-hardware";
import {
  DEFAULT_MACHINE,
  describedHardware,
  downloadGigabytes,
  formatGigabytes,
  GPU_MEMORY_CHOICES,
  gigabytes,
  MEMORY_CHOICES,
  toRecommendInput,
  usableGpu,
} from "./local-hardware";

/** Select value for the choice that downloads a model onto the server's own machine. */
export const LOCAL_PROVIDER_ID = "__lares_local__";

export type LocalConnection = { provider: string; modelId: string; credentialId?: string };

type InstallProgress = { status: string; fraction?: number };

const STATUS_KEY = ["models", "local-status"] as const;

/** What the server can do for local models; read on open and again on window focus. */
export function useLocalModelStatus() {
  return useQuery({ queryKey: STATUS_KEY, queryFn: () => rpc.models.local.status() });
}

/**
 * Picks a model that fits the server's machine, downloads it with Ollama and connects it.
 * Only the server's owner can do this; everyone else is pointed to a provider.
 */
export function LocalModelSetup({
  onConnected,
  makeDefault = true,
  startModelId,
}: {
  onConnected: (connection: LocalConnection) => void | Promise<void>;
  /** False when the model joins a list without becoming the main model. */
  makeDefault?: boolean;
  /** Download (or switch to) this catalog model at once, as if it were picked and confirmed. */
  startModelId?: string;
}) {
  const { t, i18n } = useLingui();
  const status = useLocalModelStatus();
  const [machine, setMachine] = useState<DescribedMachine | null>(null);
  const [changing, setChanging] = useState(false);
  const [chosenId, setChosenId] = useState<string | null>(startModelId ?? null);
  const startedRef = useRef(false);
  const [progress, setProgress] = useState<InstallProgress | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  useEffect(() => () => abortRef.current?.abort(), []);

  const data = status.data;
  const detected = data?.hardware ?? null;
  const describing = detected === null || changing;
  const hardware = useMemo(
    () => (describing || !detected ? describedHardware(machine ?? DEFAULT_MACHINE) : detected),
    [describing, detected, machine],
  );
  const recommendation = useMemo(() => {
    if (!data) return null;
    const options = { kvCacheType: data.kvCacheType };
    const recommended = recommendModels(toRecommendInput(hardware), options);
    return {
      ...recommended,
      installed: planInstalled(recommended, data.installedDetails ?? [], options),
    };
  }, [data, hardware]);

  if (status.isPending)
    return (
      <div className="grid place-items-center py-6">
        <Spinner className="size-5 text-muted-foreground" aria-label={t`Checking this computer…`} />
      </div>
    );
  if (!data || !recommendation)
    return (
      <div className="grid gap-3">
        <Notice tone="error">
          <Trans>Could not check this computer.</Trans>
        </Notice>
        <div>
          <Button variant="secondary" size="sm" onClick={() => void status.refetch()}>
            <Trans>Try again</Trans>
          </Button>
        </div>
      </div>
    );
  if (!data.allowed)
    return (
      <p className="text-body text-muted-foreground">
        <Trans>Only the server's owner can download models. Choose a provider instead.</Trans>
      </p>
    );
  if (data.privateEndpointsBlocked)
    return (
      <Notice tone="warning">
        <Trans>
          This server blocks models on private addresses. The server's owner can allow them by
          setting MCP_ALLOW_PRIVATE_ENDPOINT=true on the API and worker, then restarting.
        </Trans>
      </Notice>
    );
  if (!data.ollama.reachable)
    return (
      <div className="grid gap-3">
        <p className="text-body text-foreground">
          <Trans>
            Ollama needs to be installed and running on the server's machine to run models on it.
          </Trans>
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            render={<a href="https://ollama.com/download" target="_blank" rel="noreferrer" />}
          >
            <Trans>Download Ollama</Trans>
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={status.isFetching}
            onClick={() => void status.refetch()}
          >
            <Trans>Check again</Trans>
          </Button>
        </div>
      </div>
    );

  const memory = gigabytes(hardware.totalRamBytes);
  const gpu = usableGpu(hardware);
  const gpuMemory = gpu ? gigabytes(gpu.vramBytes) : 0;
  const summary = [
    t`${memory} GB memory`,
    ...(gpu
      ? [gpu.unifiedMemory ? gpu.name : `${gpu.name}, ${formatGigabytes(gpuMemory, i18n.locale)}`]
      : []),
  ];

  const { recommended, fast, best, installed: plan } = recommendation;
  const { preferred, tooBig } = plan;
  const fits = [...recommendation.fits, ...plan.extraFits];
  const picks: Array<{ fit: ModelFit; tag: string }> = [];
  if (preferred) picks.push({ fit: preferred, tag: t`Already on this computer` });
  for (const [fit, tag] of [
    // An installed model that fits replaces the download suggestion.
    [preferred ? undefined : recommended, t`Recommended`],
    [fast, t`Faster`],
    [best, t`Best quality`],
  ] as const) {
    if (fit && !picks.some((pick) => pick.fit.model.id === fit.model.id)) picks.push({ fit, tag });
  }
  const others = fits.filter((fit) => !picks.some((pick) => pick.fit.model.id === fit.model.id));
  const selected =
    fits.find((fit) => fit.model.id === chosenId) ?? preferred ?? recommended ?? undefined;
  const installed = new Set(data.installedModels);
  const noGpu = recommendation.warnings.some((warning) => warning.startsWith("No supported GPU"));
  const onlyTiny = recommendation.warnings.some((warning) => warning.startsWith("Only very small"));

  async function install(fit: ModelFit) {
    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    setError(null);
    setProgress({ status: t`Starting…` });
    try {
      // Someone who picked a model themselves keeps it; the recommended one may step down.
      const fallbacks =
        fit.model.id === recommended?.model.id
          ? stepDownFits(fits, fit).map((other) => ({
              modelId: other.model.id,
              contextWindow: other.contextWindow,
            }))
          : [];
      const events = await rpc.models.local.install(
        { modelId: fit.model.id, contextWindow: fit.contextWindow, fallbacks },
        { signal: controller.signal },
      );
      let done: Extract<LocalModelInstallEvent, { type: "done" }> | null = null;
      for await (const event of events) {
        if (event.type === "progress")
          // Ollama's own status names layers by digest, so show one plain phase instead.
          setProgress({ status: t`Downloading…`, fraction: event.fraction });
        else if (event.type === "stepdown") {
          const label = MODEL_CATALOG.find((entry) => entry.id === event.to)?.label ?? event.to;
          setProgress({ status: t`This model was too slow on this computer. Trying ${label}…` });
        } else done = event;
      }
      if (!done) throw new Error("The download ended early");
      const installedFit = fits.find((entry) => entry.model.id === done.modelId) ?? fit;
      const contextWindow = done.contextWindow;
      setProgress({ status: t`Connecting…`, fraction: 1 });
      const saved = await rpc.models.connect({
        provider: OPENAI_COMPATIBLE_PROVIDER_ID,
        baseUrl: done.baseUrl,
        modelId: done.modelName,
        contextWindow,
        maxTokens: Math.min(8192, Math.floor(contextWindow / 4)),
        reasoning: installedFit.model.reasoning,
        supportsImages: installedFit.model.vision,
        label: t`This computer`,
        credentialId: null,
        makeDefault,
        surface: analyticsSurface(),
      });
      if (controller.signal.aborted) return;
      await onConnected({
        provider: OPENAI_COMPATIBLE_PROVIDER_ID,
        modelId: done.modelName,
        credentialId: saved?.id,
      });
    } catch (err) {
      if (controller.signal.aborted) return;
      setError(errorText(err, t`Could not download this model`));
    } finally {
      if (!controller.signal.aborted) {
        setRunning(false);
        setProgress(null);
      }
    }
  }

  return (
    <div className="grid gap-5">
      {describing ? (
        <MachineForm
          machine={machine ?? DEFAULT_MACHINE}
          disabled={running}
          onChange={setMachine}
          onDone={detected ? () => setChanging(false) : undefined}
        />
      ) : (
        <div className="flex items-center justify-between gap-3 text-body">
          <span className="flex min-w-0 flex-wrap gap-x-3 text-foreground">
            {summary.map((part) => (
              <span key={part}>{part}</span>
            ))}
          </span>
          <Button
            variant="text"
            size="xs"
            className="shrink-0 text-muted-foreground"
            disabled={running}
            onClick={() => {
              setMachine(null);
              setChanging(true);
            }}
          >
            <Trans>Change</Trans>
          </Button>
        </div>
      )}
      {fits.length === 0 && tooBig.length === 0 ? (
        <Notice tone="warning">
          <Trans>
            No model fits this computer's free memory. Close other apps or choose a provider.
          </Trans>
        </Notice>
      ) : (
        <>
          {onlyTiny ? (
            <Notice tone="warning">
              <Trans>
                Only very small models fit. They can chat but often get multi-step work wrong.
              </Trans>
            </Notice>
          ) : noGpu ? (
            <Notice tone="warning">
              <Trans>No supported graphics card found, so models run on the processor.</Trans>
            </Notice>
          ) : null}
          <RadioGroup
            aria-label={t`Model`}
            value={selected?.model.id ?? ""}
            disabled={running}
            onValueChange={(value) => setChosenId(String(value))}
          >
            {picks.map(({ fit, tag }) => (
              <FitRow
                key={fit.model.id}
                fit={fit}
                tag={tag}
                installed={installed.has(fit.model.id) && fit !== preferred}
              />
            ))}
          </RadioGroup>
          {others.length || tooBig.length ? (
            <Disclosure
              summary={t`Other models that fit`}
              className="text-body text-muted-foreground"
            >
              <RadioGroup
                aria-label={t`Other models that fit`}
                className="mt-3"
                value={selected?.model.id ?? ""}
                disabled={running}
                onValueChange={(value) => setChosenId(String(value))}
              >
                {others.map((fit) => (
                  <FitRow key={fit.model.id} fit={fit} installed={installed.has(fit.model.id)} />
                ))}
                {tooBig.map((model) => (
                  <TooBigRow key={model.id} model={model} />
                ))}
              </RadioGroup>
            </Disclosure>
          ) : null}
        </>
      )}
      {progress ? (
        <Progress
          value={progress.fraction === undefined ? null : Math.round(progress.fraction * 100)}
          aria-label={t`Download progress`}
        >
          <div className="flex w-full items-baseline justify-between gap-3 text-body-sm">
            <span className="min-w-0 truncate text-muted-foreground">{progress.status}</span>
            {progress.fraction === undefined ? null : (
              <span className="tabular-nums text-foreground">
                {Math.round(progress.fraction * 100)}%
              </span>
            )}
          </div>
        </Progress>
      ) : null}
      {error ? <Notice tone="error">{error}</Notice> : null}
      {startModelId && selected?.model.id === startModelId ? (
        <RunOnce
          run={() => {
            if (startedRef.current) return;
            startedRef.current = true;
            void install(selected);
          }}
        />
      ) : null}
      {selected ? (
        <div>
          <Button disabled={running} onClick={() => void install(selected)}>
            {error ? (
              <Trans>Try again</Trans>
            ) : installed.has(selected.model.id) ? (
              <Trans>Use this model</Trans>
            ) : (
              <Trans>Download and use</Trans>
            )}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function RunOnce({ run }: { run: () => void }) {
  useEffect(run, [run]);
  return null;
}

function FitRow({
  fit,
  tag,
  installed,
}: {
  fit: ModelFit;
  tag?: string;
  /** Show that the model is already on this computer (the tag says so when it is the pick). */
  installed: boolean;
}) {
  const { t, i18n } = useLingui();
  const where = {
    gpu: t`On the GPU`,
    hybrid: t`Split between GPU and memory`,
    cpu: t`On the processor`,
  }[fit.placement];
  const speed = {
    fast: t`Fast`,
    good: t`Good speed`,
    slow: t`Slow`,
    "very slow": t`Very slow`,
  }[fit.speed];
  const size = downloadGigabytes(fit.model.sizeBytes, i18n.locale);
  const id = `local-model-${fit.model.id}`;
  return (
    <FieldLabel
      htmlFor={id}
      className="w-full cursor-pointer items-start gap-3 rounded-lg border border-border px-3 py-2.5 has-data-checked:border-foreground/40"
    >
      <RadioGroupItem id={id} value={fit.model.id} className="mt-0.5" />
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="flex flex-wrap items-baseline gap-x-2">
          <span className="text-body font-medium text-foreground">{fit.model.label}</span>
          {tag ? <span className="text-body-sm text-muted-foreground">{tag}</span> : null}
        </span>
        <span className="flex flex-wrap gap-x-3 text-body-sm text-muted-foreground">
          {installed ? <span>{t`On this computer`}</span> : null}
          <span>{size}</span>
          <span>{where}</span>
          <span>{speed}</span>
        </span>
      </span>
    </FieldLabel>
  );
}

function TooBigRow({ model }: { model: ModelFit["model"] }) {
  const { t, i18n } = useLingui();
  const id = `local-model-${model.id}`;
  return (
    <FieldLabel
      htmlFor={id}
      className="w-full items-start gap-3 rounded-lg border border-border px-3 py-2.5 opacity-60"
    >
      <RadioGroupItem id={id} value={model.id} disabled className="mt-0.5" />
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="text-body font-medium text-foreground">{model.label}</span>
        <span className="flex flex-wrap gap-x-3 text-body-sm text-muted-foreground">
          <span>{t`On this computer`}</span>
          <span>{downloadGigabytes(model.sizeBytes, i18n.locale)}</span>
          <span>{t`Too big, likely very slow`}</span>
        </span>
      </span>
    </FieldLabel>
  );
}

function MachineForm({
  machine,
  disabled,
  onChange,
  onDone,
}: {
  machine: DescribedMachine;
  disabled: boolean;
  onChange: (machine: DescribedMachine) => void;
  onDone?: () => void;
}) {
  const { t, i18n } = useLingui();
  const graphics: ReadonlyArray<{ value: GraphicsKind; label: string }> = [
    { value: "apple", label: t`Apple Silicon` },
    { value: "nvidia", label: t`NVIDIA` },
    { value: "amd", label: t`AMD` },
    { value: "none", label: t`None or other` },
  ];
  const hasGpuMemory = machine.graphics === "nvidia" || machine.graphics === "amd";
  return (
    <div className="grid gap-3">
      <p className="text-body text-muted-foreground">
        <Trans>Describe the computer that runs the server.</Trans>
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="grid gap-1.5">
          <FieldLabel htmlFor="local-memory">
            <Trans>Memory</Trans>
          </FieldLabel>
          <OptionSelect
            id="local-memory"
            value={String(machine.memoryGb)}
            disabled={disabled}
            options={MEMORY_CHOICES.map((gb) => ({
              value: String(gb),
              label: formatGigabytes(gb, i18n.locale),
            }))}
            onValueChange={(value) => onChange({ ...machine, memoryGb: Number(value) })}
          />
        </div>
        <div className="grid gap-1.5">
          <FieldLabel htmlFor="local-graphics">
            <Trans>Graphics</Trans>
          </FieldLabel>
          <OptionSelect
            id="local-graphics"
            value={machine.graphics}
            disabled={disabled}
            options={graphics}
            onValueChange={(value) => onChange({ ...machine, graphics: value })}
          />
        </div>
        {hasGpuMemory ? (
          <div className="grid gap-1.5">
            <FieldLabel htmlFor="local-gpu-memory">
              <Trans>GPU memory</Trans>
            </FieldLabel>
            <OptionSelect
              id="local-gpu-memory"
              value={String(machine.gpuMemoryGb)}
              disabled={disabled}
              options={GPU_MEMORY_CHOICES.map((gb) => ({
                value: String(gb),
                label: formatGigabytes(gb, i18n.locale),
              }))}
              onValueChange={(value) => onChange({ ...machine, gpuMemoryGb: Number(value) })}
            />
          </div>
        ) : null}
      </div>
      {onDone ? (
        <div>
          <Button variant="text" size="xs" className="text-muted-foreground" onClick={onDone}>
            <Trans>Use detected hardware</Trans>
          </Button>
        </div>
      ) : null}
    </div>
  );
}

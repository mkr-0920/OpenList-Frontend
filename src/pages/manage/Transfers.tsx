import {
  Button,
  Heading,
  Modal,
  ModalBody,
  ModalContent,
  ModalFooter,
  ModalHeader,
  ModalOverlay,
} from "@hope-ui/solid"
import {
  batch,
  createEffect,
  createMemo,
  createSignal,
  For,
  onCleanup,
  Show,
  untrack,
} from "solid-js"
import { createStore, reconcile } from "solid-js/store"
import { useManageTitle, useT } from "~/hooks"
import { me } from "~/store"
import { UserMethods } from "~/types"
import { r } from "~/utils"
import "./transfers.css"

const transferNumbers = [
  "id",
  "active",
  "target",
  "max",
  "part_size",
  "bytes",
  "read_bytes",
  "speed",
  "ttfb_ms",
  "retries",
  "throttles",
] as const

type Worker = {
  id: number
  state: "waiting" | "requesting" | "reading" | "retry" | "ready"
  speed: number
}

type Transfer = Record<(typeof transferNumbers)[number], number> & {
  driver: string
  priority: "playback" | "normal" | "preload"
  adaptive: boolean
  seeking?: boolean
  promoted?: boolean
  workers: Worker[]
}

const cacheNumbers = [
  "capacity_bytes",
  "used_bytes",
  "inflight_bytes",
  "ttl_seconds",
  "entries",
  "hits",
  "misses",
  "merged",
  "hit_bytes",
  "evictions",
] as const

type Cache = Record<(typeof cacheNumbers)[number], number> & {
  enabled: boolean
}

const playbackNumbers = [
  "id",
  "active",
  "target",
  "max",
  "part_size",
  "speed",
  "bytes",
  "retries",
  "throttles",
] as const

type PlaybackSession = Record<(typeof playbackNumbers)[number], number> & {
  name: string
  client: string
  state: "playing" | "paused" | "buffering" | "opening"
  position_seconds: number | null
  duration_seconds: number | null
  buffer_seconds: number | null
  driver: string
}

type Status =
  | "loading"
  | "refreshing"
  | "live"
  | "denied"
  | "unavailable"
  | "error"
type ReadError = Extract<Status, "denied" | "unavailable" | "error">
type Translate = ReturnType<typeof useT>

type SpeedSample = {
  time: number
  speed: number
  active: boolean
  continuous: boolean
}

const refreshInterval = 1000
const cacheInterval = 3000
const errorInterval = 5000
const historyWindow = 30_000

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}

function isWorker(value: unknown): value is Worker {
  return (
    isRecord(value) &&
    Number.isSafeInteger(value.id) &&
    Number.isFinite(value.speed) &&
    (value.state === "waiting" ||
      value.state === "requesting" ||
      value.state === "reading" ||
      value.state === "retry" ||
      value.state === "ready")
  )
}

function isTransfer(value: unknown): value is Transfer {
  return (
    isRecord(value) &&
    transferNumbers.every((field) => Number.isFinite(value[field])) &&
    Number.isSafeInteger(value.id) &&
    typeof value.driver === "string" &&
    typeof value.adaptive === "boolean" &&
    (value.seeking === undefined || typeof value.seeking === "boolean") &&
    (value.promoted === undefined || typeof value.promoted === "boolean") &&
    (value.priority === "playback" ||
      value.priority === "normal" ||
      value.priority === "preload") &&
    Array.isArray(value.workers) &&
    value.workers.every(isWorker)
  )
}

function readSnapshot<T>(
  response: unknown,
  isSnapshot: (data: unknown) => data is T,
): T | ReadError {
  // Older servers may serve their HTML app shell at an unknown route.
  if (
    typeof response === "string" &&
    /^\s*<(?:!doctype\s+html|html\b)/i.test(response)
  ) {
    return "unavailable"
  }
  if (!isRecord(response)) return "error"
  if (response.code === 401 || response.code === 403) return "denied"
  if (response.code === 404) return "unavailable"
  if (response.code === 200 && isSnapshot(response.data)) return response.data
  return "error"
}

async function fetchTransfers(signal: AbortSignal) {
  try {
    const response = await r.get<unknown, unknown>("/admin/downloads/active", {
      signal,
      timeout: 8000,
    })

    return readSnapshot(
      response,
      (data): data is Transfer[] =>
        Array.isArray(data) && data.every(isTransfer),
    )
  } catch {
    return "error" as const
  }
}

async function fetchCache(signal: AbortSignal, clear = false) {
  const config = { signal, timeout: 8000 }
  try {
    const response = clear
      ? await r.post<unknown, unknown>(
          "/admin/downloads/cache/clear",
          undefined,
          config,
        )
      : await r.get<unknown, unknown>("/admin/downloads/cache", config)
    return readSnapshot(
      response,
      (data): data is Cache =>
        isRecord(data) &&
        typeof data.enabled === "boolean" &&
        cacheNumbers.every((field) => {
          const number = data[field]
          return (
            typeof number === "number" &&
            Number.isInteger(number) &&
            number >= 0
          )
        }),
    )
  } catch {
    return "error" as const
  }
}

async function fetchPlaybackSessions(signal: AbortSignal) {
  try {
    const response = await r.get<unknown, unknown>("/admin/playback/sessions", {
      signal,
      timeout: 8000,
    })
    return readSnapshot(
      response,
      (data): data is PlaybackSession[] =>
        Array.isArray(data) &&
        data.every(
          (session: unknown) =>
            isRecord(session) &&
            playbackNumbers.every((field) => Number.isFinite(session[field])) &&
            Number.isSafeInteger(session.id) &&
            typeof session.name === "string" &&
            typeof session.client === "string" &&
            typeof session.driver === "string" &&
            (session.position_seconds === null ||
              Number.isFinite(session.position_seconds)) &&
            (session.duration_seconds === null ||
              Number.isFinite(session.duration_seconds)) &&
            (session.buffer_seconds === null ||
              Number.isFinite(session.buffer_seconds)) &&
            (session.state === "playing" ||
              session.state === "paused" ||
              session.state === "buffering" ||
              session.state === "opening"),
        ),
    )
  } catch {
    return "error" as const
  }
}

function size(bytes: number) {
  const units = ["B", "KiB", "MiB", "GiB", "TiB"]
  let i = 0
  while (bytes >= 1024 && i < units.length - 1) {
    bytes /= 1024
    i++
  }
  return `${Number(bytes.toFixed(2))} ${units[i]}`
}

function speed(bytesPerSecond: number) {
  return size(bytesPerSecond) + "/s"
}

function Metric(props: { label: string; value: string | number }) {
  return (
    <div>
      <dt>{props.label}</dt>
      <dd>{props.value}</dd>
    </div>
  )
}

function clockTime(seconds: number | null) {
  if (seconds === null) return "—"
  const total = Math.floor(seconds)
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor(total / 60) % 60
  const remainder = String(total % 60).padStart(2, "0")
  return hours
    ? `${hours}:${String(minutes).padStart(2, "0")}:${remainder}`
    : `${minutes}:${remainder}`
}

function PlaybackPanel(props: { t: Translate; polling: boolean }) {
  const t = props.t
  const [data, setData] = createStore({ sessions: [] as PlaybackSession[] })
  const [status, setStatus] = createSignal<"loading" | "live" | ReadError>(
    "loading",
  )

  createEffect(() => {
    if (!props.polling) return
    const state = untrack(status)
    if (state === "unavailable" || state === "denied") return

    const controller = new AbortController()
    let timer: number | undefined
    onCleanup(() => {
      controller.abort()
      clearTimeout(timer)
    })
    const poll = async () => {
      const outcome = await fetchPlaybackSessions(controller.signal)
      if (controller.signal.aborted || document.hidden) return
      batch(() => {
        if (typeof outcome === "string") {
          setStatus(outcome)
          if (outcome !== "error") setData("sessions", [])
        } else {
          setData("sessions", reconcile(outcome))
          setStatus("live")
        }
      })
      if (typeof outcome !== "string" || outcome === "error")
        timer = window.setTimeout(
          poll,
          outcome === "error" ? errorInterval : refreshInterval,
        )
    }
    void poll()
  })

  const notice = () => {
    switch (status()) {
      case "loading":
        return "sessionsLoading"
      case "unavailable":
        return "sessionsUnavailable"
      case "denied":
        return "denied"
      case "error":
        return data.sessions.length ? "sessionsStale" : "sessionsError"
      case "live":
        if (!data.sessions.length) return "sessionsEmpty"
    }
  }

  return (
    <section class="tm-playback" aria-labelledby="tm-playback-heading">
      <h2 id="tm-playback-heading">{t("sessionsTitle")}</h2>
      <Show when={notice()}>
        {(key) => (
          <p class="tm-playback-notice" role="status">
            {t(key())}
          </p>
        )}
      </Show>
      <Show when={data.sessions.length}>
        <ul class="tm-sessions">
          <For each={data.sessions}>
            {(session) => (
              <li class="tm-session">
                <header>
                  <h3>{session.name}</h3>
                  <span class="tm-session-state" data-state={session.state}>
                    {t(`sessionState.${session.state}`)}
                  </span>
                </header>
                <p class="tm-session-client">
                  {t("sessionClient", { client: session.client })}
                </p>
                <dl class="tm-session-metrics">
                  <Metric
                    label={t("sessionProgress")}
                    value={`${clockTime(session.position_seconds)} / ${clockTime(session.duration_seconds)}`}
                  />
                  <Metric
                    label={t("sessionBuffer")}
                    value={
                      session.buffer_seconds === null
                        ? t("sessionNotReported")
                        : t("cacheSeconds", {
                            seconds: Number(session.buffer_seconds.toFixed(1)),
                          })
                    }
                  />
                </dl>
                <Show
                  when={session.driver}
                  fallback={
                    <p class="tm-playback-notice">{t("sessionNoOrigin")}</p>
                  }
                >
                  <dl class="tm-session-metrics tm-session-origin">
                    <Metric label={t("sessionDriver")} value={session.driver} />
                    <Metric
                      label={t("sessionSpeed")}
                      value={speed(session.speed)}
                    />
                    <Metric
                      label={t("target")}
                      value={`${session.active} / ${session.target} / ${session.max}`}
                    />
                    <Metric label={t("part")} value={size(session.part_size)} />
                    <Metric label={t("origin")} value={size(session.bytes)} />
                    <Metric label={t("attempts")} value={session.retries} />
                    <Metric label={t("throttles")} value={session.throttles} />
                  </dl>
                </Show>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </section>
  )
}

function CachePanel(props: { t: Translate; polling: boolean }) {
  const t = props.t
  const [cache, setCache] = createSignal<Cache>()
  const [status, setStatus] = createSignal<"loading" | "live" | ReadError>(
    "loading",
  )
  const [confirm, setConfirm] = createSignal(false)
  const [clearing, setClearing] = createSignal(false)
  const [feedback, setFeedback] = createSignal<
    "cacheCleared" | "cacheClearError"
  >()
  const lifetime = new AbortController()
  onCleanup(() => lifetime.abort())

  createEffect(() => {
    if (!props.polling || clearing()) return
    if (untrack(status) === "unavailable" || untrack(status) === "denied")
      return

    const controller = new AbortController()
    let timer: number | undefined
    onCleanup(() => {
      controller.abort()
      clearTimeout(timer)
    })

    const poll = async () => {
      const outcome = await fetchCache(controller.signal)
      if (controller.signal.aborted || document.hidden) return
      if (typeof outcome === "string") {
        setStatus(outcome)
        if (outcome === "error") timer = window.setTimeout(poll, errorInterval)
        return
      }
      batch(() => {
        setCache(outcome)
        setStatus("live")
      })
      timer = window.setTimeout(poll, cacheInterval)
    }
    void poll()
  })

  async function clearIdle() {
    batch(() => {
      setConfirm(false)
      setClearing(true)
      setFeedback(undefined)
    })
    const outcome = await fetchCache(lifetime.signal, true)
    if (lifetime.signal.aborted) return
    batch(() => {
      if (typeof outcome === "string") {
        setFeedback("cacheClearError")
      } else {
        setCache(outcome)
        setStatus("live")
        setFeedback("cacheCleared")
      }
      setClearing(false)
    })
  }

  const readNotice = () => {
    if (status() === "denied") return "denied"
    if (status() === "error") return cache() ? "cacheStale" : "cacheError"
    if (status() === "loading") return "cacheLoading"
  }
  const hitRate = (value: Cache) => {
    const total = value.hits + value.misses
    return total
      ? `${((100 * value.hits) / total).toFixed(1)}%`
      : t("cacheNoSamples")
  }

  return (
    <Show when={status() !== "unavailable"}>
      <section class="tm-cache" aria-labelledby="tm-cache-heading">
        <header class="tm-cache-head">
          <h2 id="tm-cache-heading">{t("cacheTitle")}</h2>
          <Show when={status() !== "denied" && cache()}>
            {(snapshot) => (
              <>
                <span class="tm-cache-mode" data-enabled={snapshot().enabled}>
                  {t(snapshot().enabled ? "cacheEnabled" : "cacheDisabled")}
                </span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!snapshot().enabled || clearing()}
                  onClick={() => setConfirm(true)}
                >
                  {t("cacheClear")}
                </Button>
              </>
            )}
          </Show>
        </header>
        <Show when={status() !== "denied" && cache()}>
          {(snapshot) => (
            <div class="tm-cache-body">
              <dl class="tm-cache-capacity">
                <div>
                  <dt>{t("cacheCapacity")}</dt>
                  <dd>
                    {`${size(snapshot().used_bytes)} / ${size(snapshot().capacity_bytes)}`}
                    <Show when={snapshot().capacity_bytes > 0}>
                      <span class="tm-cache-meter" aria-hidden="true">
                        <span
                          style={{
                            width: `${100 * Math.min(snapshot().used_bytes / snapshot().capacity_bytes, 1)}%`,
                          }}
                        />
                      </span>
                    </Show>
                  </dd>
                </div>
                <Metric
                  label={t("cacheInflight")}
                  value={size(snapshot().inflight_bytes)}
                />
              </dl>
              <dl class="tm-cache-metrics">
                <Metric label={t("cacheRate")} value={hitRate(snapshot())} />
                <Metric
                  label={t("cacheHitBytes")}
                  value={size(snapshot().hit_bytes)}
                />
                <Metric label={t("cacheMerged")} value={snapshot().merged} />
                <Metric label={t("cacheEntries")} value={snapshot().entries} />
                <Metric
                  label={t("cacheTTL")}
                  value={t("cacheSeconds", { seconds: snapshot().ttl_seconds })}
                />
                <Metric
                  label={t("cacheEvictions")}
                  value={snapshot().evictions}
                />
              </dl>
            </div>
          )}
        </Show>
        <div class="tm-cache-notice" role="status">
          <Show when={readNotice()}>{(key) => <span>{t(key())}</span>}</Show>
          <Show when={clearing() ? "cacheClearing" : feedback()}>
            {(key) => <span data-feedback={key()}>{t(key())}</span>}
          </Show>
        </div>
        <Modal opened={confirm()} onClose={() => setConfirm(false)}>
          <ModalOverlay />
          <ModalContent>
            <ModalHeader>{t("cacheClear")}</ModalHeader>
            <ModalBody>{t("cacheClearConfirm")}</ModalBody>
            <ModalFooter>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setConfirm(false)}
              >
                {t("cacheCancel")}
              </Button>
              <Button size="sm" onClick={clearIdle}>
                {t("cacheConfirm")}
              </Button>
            </ModalFooter>
          </ModalContent>
        </Modal>
      </section>
    </Show>
  )
}

function TransferTrend(props: { samples: SpeedSample[]; t: Translate }) {
  const chart = createMemo(() => {
    const samples = props.samples
    if (!samples.some((sample) => sample.active)) return
    const peak = Math.max(...samples.map((sample) => sample.speed))
    const last = samples[samples.length - 1]
    const points = samples.map((sample, index) => ({
      x: 4 + (1 - (last.time - sample.time) / historyWindow) * 352,
      y: 58 - (sample.speed / Math.max(peak, 1)) * 51,
      continuous: index > 0 && sample.continuous,
    }))
    return {
      peak,
      path: points
        .map(({ x, y, continuous }) => `${continuous ? "L" : "M"}${x} ${y}`)
        .join(" "),
      isolated: points.filter(
        (point, index) => !point.continuous && !points[index + 1]?.continuous,
      ),
      latest: points[points.length - 1],
    }
  })

  return (
    <figure class="tm-trend">
      <figcaption>
        <span>{props.t("trend")}</span>
        <Show when={chart()}>
          {(current) => (
            <span>{props.t("peak", { speed: speed(current().peak) })}</span>
          )}
        </Show>
      </figcaption>
      <Show
        when={chart()}
        fallback={<p class="tm-trend-empty">{props.t("trendEmpty")}</p>}
      >
        {(current) => (
          <>
            <svg
              viewBox="0 0 360 65"
              preserveAspectRatio="none"
              role="img"
              aria-label={props.t("trend")}
            >
              <path class="tm-trend-grid" d="M4 7H356 M4 32.5H356 M4 58H356" />
              <path class="tm-trend-line" d={current().path} />
              <For each={current().isolated}>
                {(point) => (
                  <circle
                    class="tm-trend-point"
                    cx={point.x}
                    cy={point.y}
                    r="1.6"
                  />
                )}
              </For>
              <circle
                class="tm-trend-point"
                cx={current().latest.x}
                cy={current().latest.y}
                r="2.6"
              />
            </svg>
            <div class="tm-trend-axis" aria-hidden="true">
              <span>{props.t("trendStart")}</span>
              <span>{props.t("trendLatest")}</span>
            </div>
          </>
        )}
      </Show>
    </figure>
  )
}

function TransferCard(props: { task: Transfer; t: Translate }) {
  const task = props.task
  const t = props.t
  const [open, setOpen] = createSignal(false)

  return (
    <article class="tm-card">
      <header class="tm-card-head">
        <div>
          <h2>
            {task.driver || t("unknown")} <span>#{task.id}</span>
          </h2>
          <p>
            {t(task.priority)} · {t(task.adaptive ? "adaptive" : "fixed")}
          </p>
        </div>
        <strong>{speed(task.speed)}</strong>
      </header>
      <Show when={task.seeking || task.promoted}>
        <div class="tm-task-states">
          <Show when={task.seeking}>
            <span>{t("seeking")}</span>
          </Show>
          <Show when={task.promoted}>
            <span>{t("promoted")}</span>
          </Show>
        </div>
      </Show>
      <dl class="tm-metrics">
        <Metric
          label={t("target")}
          value={`${task.active} / ${task.target} / ${task.max}`}
        />
        <Metric
          label={t(task.adaptive ? "currentPart" : "part")}
          value={size(task.part_size)}
        />
        <Metric label={t("origin")} value={size(task.bytes)} />
        <Metric label={t("delivered")} value={size(task.read_bytes)} />
        <Metric
          label={t("ttfb")}
          value={task.ttfb_ms < 0 ? "—" : `${task.ttfb_ms} ms`}
        />
        <Metric label={t("attempts")} value={task.retries} />
        <Metric label={t("throttles")} value={task.throttles} />
      </dl>
      <button
        class="tm-toggle"
        type="button"
        aria-expanded={open()}
        onClick={() => setOpen((value) => !value)}
      >
        <span>
          {t("details")} ({task.workers.length})
        </span>
        <span aria-hidden="true" />
      </button>
      <Show when={open()}>
        <Show
          when={task.workers.length}
          fallback={<p class="tm-no-workers">{t("noWorkers")}</p>}
        >
          <ul class="tm-workers">
            <For each={task.workers}>
              {(worker) => (
                <li class="tm-worker">
                  <span>{t("partNumber", { id: worker.id })}</span>
                  <span>
                    {t(worker.state === "retry" ? "retrying" : worker.state)}
                  </span>
                  <meter
                    aria-hidden="true"
                    value={worker.speed}
                    max={Math.max(task.speed, worker.speed, 1)}
                  />
                  <span>{speed(worker.speed)}</span>
                </li>
              )}
            </For>
          </ul>
        </Show>
      </Show>
    </article>
  )
}

function Monitor(props: { t: Translate }) {
  const t = props.t
  const [data, setData] = createStore({ tasks: [] as Transfer[] })
  const [samples, setSamples] = createSignal<SpeedSample[]>([])
  const [status, setStatus] = createSignal<Status>("loading")
  const [paused, setPaused] = createSignal(false)
  const [visible, setVisible] = createSignal(!document.hidden)
  const [retry, setRetry] = createSignal(0)

  const onVisibility = () => setVisible(!document.hidden)
  document.addEventListener("visibilitychange", onVisibility)
  onCleanup(() =>
    document.removeEventListener("visibilitychange", onVisibility),
  )

  createEffect(() => {
    retry()
    const state = untrack(status)
    if (paused() || !visible() || state === "denied" || state === "unavailable")
      return

    const controller = new AbortController()
    let timer: number | undefined
    let lastSuccess: number | undefined
    onCleanup(() => {
      clearTimeout(timer)
      controller.abort()
    })

    const poll = async () => {
      const outcome = await fetchTransfers(controller.signal)
      if (controller.signal.aborted || document.hidden) return

      if (typeof outcome === "string") {
        lastSuccess = undefined
        if (outcome !== "error") {
          batch(() => {
            setData("tasks", [])
            setSamples([])
            setStatus(outcome)
          })
          return
        }
        setStatus(outcome)
        timer = window.setTimeout(poll, errorInterval)
        return
      }

      const time = performance.now()
      const sample = {
        time,
        speed: outcome.reduce((sum, task) => sum + task.speed, 0),
        active: outcome.length > 0,
        continuous:
          lastSuccess !== undefined &&
          time - lastSuccess <= 2.5 * refreshInterval,
      }
      lastSuccess = time
      batch(() => {
        setData("tasks", reconcile(outcome))
        setSamples((previous) => [
          ...previous.filter((point) => time - point.time <= historyWindow),
          sample,
        ])
        setStatus("live")
      })
      timer = window.setTimeout(poll, refreshInterval)
    }

    setStatus(() => (untrack(samples).length ? "refreshing" : "loading"))
    void poll()
  })

  const currentSpeed = () => samples().at(-1)?.speed ?? 0
  const active = createMemo(() =>
    data.tasks.reduce((sum, task) => sum + task.active, 0),
  )
  const displayedStatus = () => {
    const state = status()
    if (state === "denied" || state === "unavailable") return state
    if (paused()) return "paused"
    if (!visible()) return "hidden"
    if (state === "error" && samples().length) return "stale"
    return state
  }
  const retryNow = () =>
    batch(() => {
      setStatus("loading")
      setRetry((value) => value + 1)
    })

  return (
    <>
      <div class="tm-toolbar">
        <p class="tm-state" data-state={displayedStatus()} role="status">
          <span aria-hidden="true" />
          {t(displayedStatus())}
        </p>
        <div class="tm-actions">
          <Show
            when={
              visible() &&
              !paused() &&
              (status() === "error" ||
                status() === "denied" ||
                status() === "unavailable")
            }
          >
            <Button size="sm" onClick={retryNow}>
              {t("retry")}
            </Button>
          </Show>
          <Show when={samples().length > 0 || status() !== "loading"}>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setPaused((value) => !value)}
            >
              {t(paused() ? "resume" : "pause")}
            </Button>
          </Show>
        </div>
      </div>
      <Show when={samples().length}>
        <div class="tm-summary">
          <dl class="tm-overview">
            <Metric label={t("speed")} value={speed(currentSpeed())} />
            <Metric label={t("tasks")} value={data.tasks.length} />
            <Metric label={t("active")} value={active()} />
          </dl>
          <TransferTrend samples={samples()} t={t} />
        </div>
      </Show>
      <PlaybackPanel t={t} polling={!paused() && visible()} />
      <CachePanel t={t} polling={!paused() && visible()} />
      <Show when={samples().length}>
        <For
          each={data.tasks}
          fallback={
            <div class="tm-empty">
              <h2>{t("empty")}</h2>
              <p>{t("hint")}</p>
            </div>
          }
        >
          {(task) => <TransferCard task={task} t={t} />}
        </For>
      </Show>
    </>
  )
}

export default function Transfers() {
  useManageTitle("manage.sidemenu.transfers")
  const translate = useT()
  const t: Translate = (key, params) =>
    translate(`manage.transfers.${key}`, params)
  const session = () => {
    const user = me()
    return UserMethods.is_admin(user) ? String(user.id) : undefined
  }

  return (
    <section class="transfer-monitor">
      <Heading as="h1">{t("title")}</Heading>
      <Show
        when={session()}
        keyed
        fallback={
          <p class="tm-denied" role="status">
            {t("denied")}
          </p>
        }
      >
        {(_session) => <Monitor t={t} />}
      </Show>
    </section>
  )
}

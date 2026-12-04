export * as ScrumPlugin from "./scrum.js"

import { define } from "@opencode/plugin/effect/plugin"
import { and, eq, exists, isNull, lt, notLike, sql } from "drizzle-orm"
import { Duration, Effect, Schedule, Stream } from "effect"
import { Global } from "@opencode/util/global"
import { sameDirectory } from "@opencode/util/path"
import { Agent } from "../agent.js"
import { Config } from "../config.js"
import { Database } from "../database/database.js"
import type { EffectDrizzleSqlite } from "../database/drizzle.js"
import { AbsolutePath } from "../schema.js"
import { ProjectTable } from "../project/sql.js"
import { Session } from "../session.js"
import { SessionTable } from "../session/sql.js"
import { SessionMessage } from "../session/message.js"
import { Todo } from "../todo.js"

// One coordinator session for the whole server; Session.create adopts a reused ID,
// so instantiation from several locations converges on the same row. Adoption is
// anchored to the config directory (like the Voice Inbox), NOT to whichever project
// location booted the plugin first — an ambient location would nest the coordinator
// under some unrelated project in the sidebar.
const ScrumSessionID = Session.ID.make("ses_scrum")
const DAY_MS = 86_400_000
const IDLE_PROJECT_DAYS = 3
const SCAN_HOURS = 6
// One-off checkouts never settle into real projects: release and orchestrator
// worktrees are created under these roots, and their time_active never moves.
// Stored paths are slash-normalized (see database/path.ts); the backslash form
// only survives rows migrated from before that normalization.
const WORKTREE_ROOT_PATTERNS = [
  "%/.local/share/opencode/worktree%",
  "%.local\\share\\opencode\\worktree%",
  "%opencode-worktrees%",
] as const

// Projects that had a real life and went quiet: not archived, quieter than the
// threshold, not an ephemeral worktree checkout, and hosts of at least one
// session — a directory that was merely touched (backup, evidence dump) has no
// sessions and would otherwise wake the coordinator forever.
export function idleProjects(db: EffectDrizzleSqlite.EffectSQLiteDatabase, options: { days: number; now: number }) {
  return db
    .select({ id: ProjectTable.id })
    .from(ProjectTable)
    .where(
      and(
        // Same predicate as Project.list's default: skip archived projects.
        isNull(ProjectTable.time_archived),
        lt(ProjectTable.time_active, options.now - options.days * DAY_MS),
        ...WORKTREE_ROOT_PATTERNS.map((pattern) => notLike(ProjectTable.worktree, pattern)),
        exists(db.select({ one: sql`1` }).from(SessionTable).where(eq(SessionTable.project_id, ProjectTable.id))),
      ),
    )
    .all()
}

export const Plugin = define({
  id: "opencode.scrum",
  effect: Effect.fnUntraced(function* (ctx) {
    const config = yield* Config.Service
    // `true` or a settings block enables the coordinator; anything else keeps the plugin dark.
    const scrum = Config.latest(yield* config.entries(), "experimental")?.scrum
    if (scrum !== true && typeof scrum !== "object") return
    const settings = typeof scrum === "object" ? scrum : {}
    const idleDays = settings.idle_project_days ?? IDLE_PROJECT_DAYS
    const scanEvery = Duration.hours(settings.scan_hours ?? SCAN_HOURS)

    const todo = yield* Todo.Service
    const database = yield* Database.Service
    const global = yield* Global.Service
    const home = AbsolutePath.make(global.config)
    yield* ctx.session
      .create({ id: ScrumSessionID, title: "Scrum", agent: Agent.ID.make("scrum"), location: { directory: home } })
      .pipe(Effect.orDie)
    // Cut over hosts that adopted the session in a project location before this fix.
    const adopted = yield* ctx.session.get({ sessionID: ScrumSessionID }).pipe(Effect.orElseSucceed(() => undefined))
    if (adopted?.location && !sameDirectory(adopted.location.directory, home))
      yield* ctx.session.move({ sessionID: ScrumSessionID, directory: home }).pipe(Effect.ignore)

    // Wakes ride the durable synthetic inbox with stable derived ids: first admission
    // wins, so repeated events, repeated scans, and duplicate plugin instances coalesce.
    const wake = (id: string, text: string) =>
      ctx.session
        .synthetic({ sessionID: ScrumSessionID, id: SessionMessage.ID.make(id), text, delivery: "queue" })
        .pipe(Effect.ignore)

    // Termination leg: a session going idle or ending wakes scrum only while open
    // todos are still addressed to it (by session id or agent name). Day-scoped ids
    // cap this at one wake per session per day, matching the nudge etiquette.
    yield* ctx.event
      .subscribe({
        types: ["session.execution.succeeded", "session.execution.failed", "session.execution.interrupted"],
      })
      .pipe(
        Stream.runForEach((event) =>
          Effect.gen(function* () {
            const sessionID = event.data.sessionID
            if (sessionID === ScrumSessionID) return
            if (event.type === "session.execution.interrupted" && event.data.reason === "shutdown") return
            const info = yield* ctx.session.get({ sessionID })
            const addressed = yield* Effect.all([
              todo.list({ assignee: sessionID, status: "open" }),
              ...(info?.agent ? [todo.list({ assignee: String(info.agent), status: "open" })] : []),
            ])
            const open = addressed.flat()
            if (open.length === 0) return
            const outcome = event.type.slice("session.execution.".length)
            yield* wake(
              `msg_scrum_done_${sessionID}_${Math.floor(Date.now() / DAY_MS)}`,
              `scrum wake: session ${sessionID} went ${outcome} with ${open.length} open todo(s) addressed to it.`,
            )
          }),
        ),
        Effect.ignore,
        Effect.forkScoped({ startImmediately: true }),
      )

    // Periodic scans, cheap enough to run every six hours (experimental.scrum.scan_hours):
    // - a daily board-review digest, so quiet days still get a triage pass;
    // - unclaimed open todos wake scrum once per item, forever (id is the todo id);
    // - idle projects arrive as one joined wake per week, not one per project, so a
    //   fleet-wide sweep is a single message instead of N self-echoing wakes.
    yield* Effect.gen(function* () {
      yield* wake(
        `msg_scrum_digest_${Math.floor(Date.now() / DAY_MS)}`,
        "scrum wake: daily board review. Reconcile open todos against reality (releases, commits, finished sessions) and mark the completed ones done with ledger notes; sweep stale and duplicate items; then if exactly one item is ripe and unowned, propose it to the user: what you see, why it matters now, shall we do it?",
      )
      const unclaimed = (yield* todo.list({ status: "all" })).filter((item) => item.status === "open" && !item.assignee)
      yield* Effect.forEach(unclaimed, (item) =>
        wake(`msg_scrum_unclaimed_${item.id}`, `scrum wake: unclaimed todo in ${item.directory}: "${item.text}"`),
      )
      const week = Math.floor(Date.now() / (7 * DAY_MS))
      const idle = yield* idleProjects(database.db, { days: idleDays, now: Date.now() }).pipe(Effect.orDie)
      if (idle.length === 0) return
      const shown = idle.slice(0, 50).map((item) => item.id)
      yield* wake(
        `msg_scrum_idle_${week}`,
        `scrum wake: ${idle.length} project(s) idle for over ${idleDays} day(s): ${shown.join(", ")}${
          idle.length > shown.length ? ` (+${idle.length - shown.length} more)` : ""
        }`,
      )
    }).pipe(Effect.ignore, Effect.repeat(Schedule.spaced(scanEvery)), Effect.forkScoped({ startImmediately: true }))
  }),
})

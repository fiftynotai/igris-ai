/**
 * Brain Engine v7.0 -- Monitoring Component
 *
 * Logs all orphan engine events (schedules, cache, lifecycle) into
 * an event_log table for observability and audit purposes.
 *
 * Provides 2 MCP tools:
 * - igris_event_log: Query the event log with filters
 * - igris_event_log_cleanup: Purge old event log entries
 *
 * Emits: (none)
 * Listens: schedule.created, schedule.enabled, schedule.disabled,
 *          schedule.deleted, schedule.fire_now, schedule.run_start,
 *          schedule.run_complete, cache.rebuilt, cache.cleaned,
 *          brief.synced, brief.created,
 *          brief.completed, session.synced, session.file.updated,
 *          instance.state_updated, memory.stored, error.stored,
 *          project.registered, agent_event.recorded,
 *          subconscious.bootstrap_failed,
 *          perception.run_started, perception.run_succeeded,
 *          perception.run_failed, perception.run_skipped
 *
 * @module engine/components/monitoring
 * @author fifty.dev
 */

import { ensureMachineIdentity, type MachineIdentity } from '../../../machine-identity.js';
import { getDb } from '../../../db.js';
import type {
  BrainComponent,
  ComponentContext,
  Migration,
  ToolDefinition,
  EventDef,
  EventPayload,
} from '../../types.js';
import { errMsg } from '../../helpers.js';
import { monitoringMigrations } from './schema.js';
import { handleEventLogQuery, handleEventLogCleanup } from './handlers.js';

// ---------------------------------------------------------------------------
// Event-to-component mapping
// ---------------------------------------------------------------------------

/** Static map from event name to the component that emits it */
const EVENT_COMPONENT_MAP: Record<string, string> = {
  'schedule.created': 'schedules',
  'schedule.enabled': 'schedules',
  'schedule.disabled': 'schedules',
  'schedule.deleted': 'schedules',
  'schedule.fire_now': 'schedules',
  'schedule.run_start': 'schedules',
  'schedule.run_complete': 'schedules',
  'cache.rebuilt': 'cache',
  'cache.cleaned': 'cache',
  'brief.synced': 'briefs',
  'brief.created': 'briefs',
  'brief.completed': 'briefs',
  'session.synced': 'sessions',
  'session.file.updated': 'sessions',
  'instance.state_updated': 'instances',
  'memory.stored': 'memory',
  'error.stored': 'errors',
  'project.registered': 'projects',
  'agent_event.recorded': 'instances',
  // FR-118 M2: the subconscious run-lifecycle + per-suggestion + verifier
  // events are no longer bus-emitted (the live path is the cognition engine,
  // which writes `cognition.subconscious.*` directly to event_log). Only the
  // schedule-bootstrap-failure event still rides the bus.
  'subconscious.bootstrap_failed': 'subconscious',
  'perception.run_started': 'perception',
  'perception.run_succeeded': 'perception',
  'perception.run_failed': 'perception',
  'perception.run_skipped': 'perception',
  // FR-241 Phase 6b (D2). Both were emitted on the bus by
  // `perception/handlers.ts` (`:631` approve, `:701`/`:737` reject) and NOBODY
  // listened, so the emits went nowhere. Two consequences, both real:
  //
  //   1. `handlePerceptionDashboard`'s `rejected_last_n` counter
  //      (`perception/handlers.ts:980-1004`) reads `event_log WHERE
  //      event_name = 'perception.candidate_rejected'` — rows that were never
  //      written — so it was STRUCTURALLY ZERO from the day it shipped.
  //   2. FR-241's headline AC ("a dashboard mutation is indistinguishable from
  //      the MCP one in `event_log`") was unfalsifiable for approve/reject,
  //      because both paths wrote nothing and `[] === []` proves nothing.
  //
  // `'perception'` — the LEGACY literal, matching the four `run_*` rows above
  // and `writePerceptionEvent`'s own `component` (`perception/events.ts:112`).
  // NOT `cognition.perception`, which is what `writeExtractorEvent` produces.
  // The L-857 naming trap: verified against a real dispatch, not assumed.
  //
  // DELIBERATELY ABSENT: `perception.rejected_pattern_recurring`. The recurring
  // branch already writes that row DIRECTLY via `writePerceptionEvent`
  // (`handlers.ts:694`) *and* re-emits it on the bus for the integrity test's
  // literal-call-site rule. Listening for it here would write it TWICE.
  'perception.candidate_approved': 'perception',
  'perception.candidate_rejected': 'perception',
};

// ---------------------------------------------------------------------------
// Component factory
// ---------------------------------------------------------------------------

export function createMonitoringComponent(): BrainComponent {
  let _ctx: ComponentContext | null = null;
  let _identity: MachineIdentity = { machine_id: null, hostname: '', aliases: [] };

  /**
   * Generic event handler -- logs any received event into event_log.
   *
   * Derives the component name from EVENT_COMPONENT_MAP,
   * extracts project_slug from payload data, and inserts a row.
   * Wrapped in try/catch -- never throws.
   */
  function onEventReceived(payload: EventPayload): void {
    try {
      const db = getDb();
      const eventName = payload.event;
      const component = EVENT_COMPONENT_MAP[eventName] ?? 'unknown';
      const projectSlug =
        (payload.data.project as string) ??
        (payload.data.project_slug as string) ??
        null;
      const instanceId =
        (payload.data.instance_id as string) ??
        (payload.data.machine_hostname as string) ??
        null;

      db.prepare(
        `INSERT INTO event_log (event_name, component, payload, machine_hostname, project_slug, instance_id, created_at, machine_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        eventName,
        component,
        JSON.stringify(payload.data),
        _identity.hostname,
        projectSlug,
        instanceId,
        payload.timestamp,
        _identity.machine_id,
      );
    } catch (err) {
      _ctx?.log.error(`Failed to log event ${payload.event}: ${errMsg(err)}`);
    }
  }

  return {
    name: 'monitoring',
    version: '1.0.0',
    depends: [],

    schema(): Migration[] {
      return monitoringMigrations;
    },

    tools(): ToolDefinition[] {
      return [
        // -----------------------------------------------------------------
        // igris_event_log
        // -----------------------------------------------------------------
        {
          name: 'igris_event_log',
          description: 'Query the engine event log. Supports filtering by event name, component, project, and time range. Returns paginated results.',
          inputSchema: {
            type: 'object' as const,
            additionalProperties: false,
            properties: {
              event_name: {
                type: 'string',
                description: 'Filter by event name (e.g. "schedule.created")',
              },
              component: {
                type: 'string',
                description: 'Filter by source component (e.g. "schedules", "cache", "briefs")',
              },
              project_slug: {
                type: 'string',
                description: 'Filter by project slug',
              },
              since: {
                type: 'string',
                description: 'Only show events after this ISO datetime',
              },
              until: {
                type: 'string',
                description: 'Only show events before this ISO datetime',
              },
              limit: {
                type: 'number',
                description: 'Max results per page (default: 100, max: 1000)',
              },
              offset: {
                type: 'number',
                description: 'Offset for pagination (default: 0)',
              },
            },
          },
          handler: (args) => handleEventLogQuery(args),
        },

        // -----------------------------------------------------------------
        // igris_event_log_cleanup
        // -----------------------------------------------------------------
        {
          name: 'igris_event_log_cleanup',
          description: 'Delete old event log entries. Removes events older than the specified retention period.',
          inputSchema: {
            type: 'object' as const,
            additionalProperties: false,
            properties: {
              retention_days: {
                type: 'number',
                description: 'Number of days to retain (default: 30, minimum: 1)',
              },
            },
          },
          handler: (args) => handleEventLogCleanup(args),
        },
      ];
    },

    events(): { emits: EventDef[]; listens: EventDef[] } {
      return {
        emits: [],
        listens: [
          { name: 'schedule.created', description: 'Log schedule creation events' },
          { name: 'schedule.enabled', description: 'Log schedule enable events' },
          { name: 'schedule.disabled', description: 'Log schedule disable events' },
          { name: 'schedule.deleted', description: 'Log schedule deletion events' },
          { name: 'schedule.fire_now', description: 'Log manual schedule fire events' },
          { name: 'schedule.run_start', description: 'Log schedule run start events' },
          { name: 'schedule.run_complete', description: 'Log schedule run completion events' },
          { name: 'cache.rebuilt', description: 'Log cache rebuild events' },
          { name: 'cache.cleaned', description: 'Log cache clean events' },
          { name: 'brief.synced', description: 'Log brief sync events' },
          { name: 'brief.created', description: 'Log brief creation events' },
          { name: 'brief.completed', description: 'Log brief completion events' },
          { name: 'session.synced', description: 'Log session sync events' },
          { name: 'session.file.updated', description: 'Log session file update events' },
          { name: 'instance.state_updated', description: 'Log instance state update events' },
          { name: 'memory.stored', description: 'Log memory storage events' },
          { name: 'error.stored', description: 'Log error storage events' },
          { name: 'project.registered', description: 'Log project registration events' },
          { name: 'agent_event.recorded', description: 'Log agent lifecycle event rows (FR-267)' },
          { name: 'subconscious.bootstrap_failed', description: 'Log subconscious schedule bootstrap failures (TD-053)' },
          { name: 'perception.run_started', description: 'Log perception extraction run start events (TD-074)' },
          { name: 'perception.run_succeeded', description: 'Log perception extraction run success events (TD-074)' },
          { name: 'perception.run_failed', description: 'Log perception extraction run failure events (TD-074)' },
          { name: 'perception.run_skipped', description: 'Log perception extraction run skipped events (TD-074)' },
          // FR-241 Phase 6b (D2) — see EVENT_COMPONENT_MAP above for why these
          // two, and why `perception.rejected_pattern_recurring` is NOT here.
          { name: 'perception.candidate_approved', description: 'Log perception candidate approvals (FR-241 D2)' },
          { name: 'perception.candidate_rejected', description: 'Log perception candidate rejections (FR-241 D2); makes perception_dashboard.rejected_last_n non-zero for the first time' },
        ],
      };
    },

    init(ctx: ComponentContext): void {
      _ctx = ctx;

      // BR-100: identity once per boot (v2 has run).
      _identity = ensureMachineIdentity();

      // Wire all event listeners -- EXPLICIT per-event calls for regex-based integrity tests
      ctx.bus.on('schedule.created', onEventReceived);
      ctx.bus.on('schedule.enabled', onEventReceived);
      ctx.bus.on('schedule.disabled', onEventReceived);
      ctx.bus.on('schedule.deleted', onEventReceived);
      ctx.bus.on('schedule.fire_now', onEventReceived);
      ctx.bus.on('schedule.run_start', onEventReceived);
      ctx.bus.on('schedule.run_complete', onEventReceived);
      ctx.bus.on('cache.rebuilt', onEventReceived);
      ctx.bus.on('cache.cleaned', onEventReceived);
      ctx.bus.on('brief.synced', onEventReceived);
      ctx.bus.on('brief.created', onEventReceived);
      ctx.bus.on('brief.completed', onEventReceived);
      ctx.bus.on('session.synced', onEventReceived);
      ctx.bus.on('session.file.updated', onEventReceived);
      ctx.bus.on('instance.state_updated', onEventReceived);
      ctx.bus.on('memory.stored', onEventReceived);
      ctx.bus.on('error.stored', onEventReceived);
      ctx.bus.on('project.registered', onEventReceived);
      ctx.bus.on('agent_event.recorded', onEventReceived);
      ctx.bus.on('subconscious.bootstrap_failed', onEventReceived);
      ctx.bus.on('perception.run_started', onEventReceived);
      ctx.bus.on('perception.run_succeeded', onEventReceived);
      ctx.bus.on('perception.run_failed', onEventReceived);
      ctx.bus.on('perception.run_skipped', onEventReceived);
      // FR-241 Phase 6b (D2). EXPLICIT per-event calls, never a loop over the
      // listens array: the event-bus integrity scanner is a STATIC SOURCE
      // REGEX, so a loop would leave it with nothing to match and the on/off
      // pairing would silently stop being checked.
      ctx.bus.on('perception.candidate_approved', onEventReceived);
      ctx.bus.on('perception.candidate_rejected', onEventReceived);

      // Run retention cleanup on init (purge events older than 30 days)
      try {
        const db = getDb();
        const result = db.prepare(
          `DELETE FROM event_log WHERE created_at < datetime('now', '-30 days')`
        ).run();
        if (result.changes > 0) {
          ctx.log.info(`Purged ${result.changes} event log entries older than 30 days`);
        }
      } catch (err) {
        ctx.log.warn(`Retention cleanup failed: ${errMsg(err)}`);
      }

      ctx.log.info('Monitoring component initialized');
    },

    destroy(): void {
      if (_ctx) {
        _ctx.bus.off('schedule.created', onEventReceived);
        _ctx.bus.off('schedule.enabled', onEventReceived);
        _ctx.bus.off('schedule.disabled', onEventReceived);
        _ctx.bus.off('schedule.deleted', onEventReceived);
        _ctx.bus.off('schedule.fire_now', onEventReceived);
        _ctx.bus.off('schedule.run_start', onEventReceived);
        _ctx.bus.off('schedule.run_complete', onEventReceived);
        _ctx.bus.off('cache.rebuilt', onEventReceived);
        _ctx.bus.off('cache.cleaned', onEventReceived);
        _ctx.bus.off('brief.synced', onEventReceived);
        _ctx.bus.off('brief.created', onEventReceived);
        _ctx.bus.off('brief.completed', onEventReceived);
        _ctx.bus.off('session.synced', onEventReceived);
        _ctx.bus.off('session.file.updated', onEventReceived);
        _ctx.bus.off('instance.state_updated', onEventReceived);
        _ctx.bus.off('memory.stored', onEventReceived);
        _ctx.bus.off('error.stored', onEventReceived);
        _ctx.bus.off('project.registered', onEventReceived);
        _ctx.bus.off('agent_event.recorded', onEventReceived);
        _ctx.bus.off('subconscious.bootstrap_failed', onEventReceived);
        _ctx.bus.off('perception.run_started', onEventReceived);
        _ctx.bus.off('perception.run_succeeded', onEventReceived);
        _ctx.bus.off('perception.run_failed', onEventReceived);
        _ctx.bus.off('perception.run_skipped', onEventReceived);
        // FR-241 Phase 6b (D2) — the matching half of the two `on` calls in
        // `init`. Explicit, for the same static-regex reason.
        _ctx.bus.off('perception.candidate_approved', onEventReceived);
        _ctx.bus.off('perception.candidate_rejected', onEventReceived);
      }
      _ctx = null;
    },
  };
}

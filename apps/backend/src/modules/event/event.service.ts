import type { PostgresDb } from "@fastify/postgres";
import type { TrackEventBatchResponse, TrackEventEnvelopeInput } from "@doem/shared";
import { eventKey, eventRepository, SessionRow, VisitorRow } from "./event.repository.js";
import { TransactionManager } from "../../utils/with-transaction.js";
import {
  buildResponse,
  collectPropertyPaths,
  collectVisitors,
  filterBySessionOwnership,
  filterByValidatedSessions,
  filterByValidation,
  filterByWebsite,
  filterInsertedEvents,
  filterNewPropertyPaths,
  type Rejections
} from "./event.helper.js";

type EventRepository = ReturnType<typeof eventRepository>;

export const eventService = (txManager: TransactionManager, repo: EventRepository) => {
  return {
    async trackBatch(data: TrackEventEnvelopeInput): Promise<TrackEventBatchResponse> {
      const { events } = data;
      const rejections: Rejections = new Map();

      // validate each event on its own, so a malformed event never fails the whole batch
      const validatedEvents = filterByValidation(events, rejections);

      await txManager.run(async (client) => {
        const websiteIds = [...new Set(validatedEvents.map(({ event }) => event.websiteId))];

        const existingWebsites = await repo.findExistingWebsites(client, websiteIds);

        const validWebsiteEvents = filterByWebsite(validatedEvents, existingWebsites, rejections);

        // validate session within the incoming batch
        const { validEvents: validSessionEvents, sessions } = filterBySessionOwnership(
          validWebsiteEvents,
          rejections
        );

        const visitors = collectVisitors(validSessionEvents);

        await repo.upsertVisitors(client, [...visitors.values()]);

        // upsert unique sessions and validate their ownershiip against existing database records
        const validSessions = await repo.upsertSessions(client, [...sessions.values()]);

        // accept only events whose sessions passed both batch-level and database-level validation
        const acceptedEvents = filterByValidatedSessions(
          validSessionEvents,
          validSessions,
          rejections
        );

        const insertedKeys = await repo.insertEvents(
          client,
          acceptedEvents.map(({ event }) => event)
        );

        const discoveredPaths = collectPropertyPaths(
          filterInsertedEvents(acceptedEvents, insertedKeys)
        );

        const existingPaths = await repo.findPropertyPaths(client, discoveredPaths);

        const catalogedEventNames = await repo.findCatalogedEventNames(client, [
          ...new Set(discoveredPaths.map(({ websiteId }) => websiteId))
        ]);

        const newPaths = filterNewPropertyPaths(
          discoveredPaths,
          existingPaths,
          catalogedEventNames
        );

        if (newPaths.length > 0) {
          await repo.insertPropertyPaths(client, newPaths);
        }
      });

      return buildResponse(events, rejections);
    }
  };
};

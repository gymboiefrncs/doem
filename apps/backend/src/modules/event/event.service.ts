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
  type DiscoveredPath,
  type Rejections
} from "./event.helper.js";

type EventRepository = ReturnType<typeof eventRepository>;

interface Logger {
  error(details: object, message: string): void;
}

export const eventService = (
  txManager: TransactionManager,
  repo: EventRepository,
  logger: Logger = console
) => {
  // runs after the events are committed, so a failure here cannot lose them
  const updateCatalog = async (discoveredPaths: DiscoveredPath[]) => {
    if (discoveredPaths.length === 0) return;

    try {
      await txManager.run(async (client) => {
        const websiteIds = [...new Set(discoveredPaths.map(({ websiteId }) => websiteId))];

        // must come before reading the catalog
        await repo.lockWebsites(client, websiteIds);

        const existingPaths = await repo.findPropertyPaths(client, discoveredPaths);

        const catalogedEventNames = await repo.findCatalogedEventNames(client, websiteIds);

        const newPaths = filterNewPropertyPaths(
          discoveredPaths,
          existingPaths,
          catalogedEventNames
        );

        if (newPaths.length > 0) {
          await repo.insertPropertyPaths(client, newPaths);
        }
      });
    } catch (error) {
      logger.error({ err: error }, "Failed to update the property catalog");
    }
  };

  return {
    async trackBatch(data: TrackEventEnvelopeInput): Promise<TrackEventBatchResponse> {
      const { events } = data;
      const rejections: Rejections = new Map();

      // validate each event on its own, so a malformed event never fails the whole batch
      const validatedEvents = filterByValidation(events, rejections);

      const storedEvents = await txManager.run(async (client) => {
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

        return filterInsertedEvents(acceptedEvents, insertedKeys);
      });

      await updateCatalog(collectPropertyPaths(storedEvents));

      return buildResponse(events, rejections);
    }
  };
};

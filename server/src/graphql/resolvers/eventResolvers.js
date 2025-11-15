const { AuthenticationError, ForbiddenError } = require('apollo-server-express');
const { withFilter } = require('graphql-subscriptions');
const { PubSub } = require('graphql-subscriptions');
const { createAuditLog } = require('../../middleware/audit');

const pubsub = new PubSub();

const eventResolvers = {
  Query: {
    events: async (parent, { filters = {}, pagination = {} }, { db }) => {
      const { first = 20, after } = pagination;
      const offset = after ? parseInt(Buffer.from(after, 'base64').toString()) : 0;

      let query = db('events')
        .select('*')
        .orderBy('start_datetime', 'desc')
        .limit(first)
        .offset(offset);

      // Apply filters
      if (filters.type) {
        query = query.where('type', filters.type.toLowerCase());
      }

      if (filters.status) {
        query = query.where('status', filters.status.toLowerCase());
      }

      if (filters.council_id) {
        query = query.where('council_id', filters.council_id);
      }

      if (filters.created_by) {
        query = query.where('created_by', filters.created_by);
      }

      if (filters.date_from) {
        query = query.where('start_datetime', '>=', filters.date_from);
      }

      if (filters.date_to) {
        query = query.where('start_datetime', '<=', filters.date_to);
      }

      if (filters.search) {
        query = query.where(function() {
          this.where('title', 'ilike', `%${filters.search}%`)
              .orWhere('description', 'ilike', `%${filters.search}%`)
              .orWhere('location', 'ilike', `%${filters.search}%`);
        });
      }

      const events = await query;

      // Get total count
      let countQuery = db('events').count('* as total');
      if (filters.type) countQuery = countQuery.where('type', filters.type.toLowerCase());
      if (filters.status) countQuery = countQuery.where('status', filters.status.toLowerCase());
      if (filters.council_id) countQuery = countQuery.where('council_id', filters.council_id);
      if (filters.created_by) countQuery = countQuery.where('created_by', filters.created_by);
      if (filters.date_from) countQuery = countQuery.where('start_datetime', '>=', filters.date_from);
      if (filters.date_to) countQuery = countQuery.where('start_datetime', '<=', filters.date_to);
      if (filters.search) {
        countQuery = countQuery.where(function() {
          this.where('title', 'ilike', `%${filters.search}%`)
              .orWhere('description', 'ilike', `%${filters.search}%`)
              .orWhere('location', 'ilike', `%${filters.search}%`);
        });
      }

      const [{ total }] = await countQuery;

      return {
        edges: events.map((event, index) => ({
          node: event,
          cursor: Buffer.from((offset + index + 1).toString()).toString('base64')
        })),
        pageInfo: {
          hasNextPage: events.length === first,
          hasPreviousPage: offset > 0,
          startCursor: events.length > 0 ? Buffer.from((offset + 1).toString()).toString('base64') : null,
          endCursor: events.length > 0 ? Buffer.from((offset + events.length).toString()).toString('base64') : null
        },
        totalCount: parseInt(total)
      };
    },

    event: async (parent, { id }, { user, db }) => {
      const event = await db('events').where({ id }).first();
      
      if (!event) return null;

      // Add user-specific fields if authenticated
      if (user) {
        const registration = await db('event_registrations')
          .where({ event_id: id, user_id: user.id })
          .first();

        event.is_registered = !!registration;
        event.can_register = !registration && 
          event.status === 'published' && 
          new Date(event.start_datetime) > new Date() &&
          (!event.max_participants || event.registered_count < event.max_participants);
      }

      return event;
    },

    upcomingEvents: async (parent, { limit }, { db }) => {
      return await db('events')
        .where('status', 'published')
        .where('start_datetime', '>', new Date())
        .orderBy('start_datetime', 'asc')
        .limit(limit);
    }
  },

  Mutation: {
    createEvent: async (parent, { input }, { user, db }) => {
      if (!user) {
        throw new AuthenticationError('Authentication required');
      }

      // Check permissions
      if (!['lagos_central_admin', 'particular_council_admin', 'conference_president'].includes(user.role)) {
        throw new ForbiddenError('Insufficient permissions to create events');
      }

      // Validate council access
      const hasAccess = await checkCouncilAccess(user, input.council_id, db);
      if (!hasAccess) {
        throw new ForbiddenError('Access denied to this council');
      }

      const [event] = await db('events').insert({
        title: input.title,
        description: input.description,
        type: input.type.toLowerCase(),
        council_id: input.council_id,
        created_by: user.id,
        start_datetime: input.start_datetime,
        end_datetime: input.end_datetime,
        location: input.location,
        latitude: input.latitude,
        longitude: input.longitude,
        max_participants: input.max_participants,
        requirements: JSON.stringify(input.requirements || []),
        requires_approval: input.requires_approval || false,
        instructions: input.instructions,
        status: 'draft'
      }).returning('*');

      // Create audit log
      await createAuditLog(
        user.id,
        'event_created',
        'event',
        event.id,
        null,
        { title: input.title, type: input.type }
      );

      return event;
    },

    updateEvent: async (parent, { id, input }, { user, db }) => {
      if (!user) {
        throw new AuthenticationError('Authentication required');
      }

      const event = await db('events').where({ id }).first();
      if (!event) {
        throw new Error('Event not found');
      }

      // Check permissions
      const hasAccess = await checkCouncilAccess(user, event.council_id, db);
      if (!hasAccess && event.created_by !== user.id) {
        throw new ForbiddenError('Access denied to this event');
      }

      const updateData = {};
      if (input.title) updateData.title = input.title;
      if (input.description) updateData.description = input.description;
      if (input.type) updateData.type = input.type.toLowerCase();
      if (input.start_datetime) updateData.start_datetime = input.start_datetime;
      if (input.end_datetime) updateData.end_datetime = input.end_datetime;
      if (input.location) updateData.location = input.location;
      if (input.latitude !== undefined) updateData.latitude = input.latitude;
      if (input.longitude !== undefined) updateData.longitude = input.longitude;
      if (input.max_participants !== undefined) updateData.max_participants = input.max_participants;
      if (input.requirements) updateData.requirements = JSON.stringify(input.requirements);
      if (input.requires_approval !== undefined) updateData.requires_approval = input.requires_approval;
      if (input.instructions) updateData.instructions = input.instructions;
      if (input.status) updateData.status = input.status.toLowerCase();

      const [updatedEvent] = await db('events')
        .where({ id })
        .update(updateData)
        .returning('*');

      // Create audit log
      await createAuditLog(
        user.id,
        'event_updated',
        'event',
        id,
        event,
        updateData
      );

      return updatedEvent;
    },

    deleteEvent: async (parent, { id }, { user, db }) => {
      if (!user) {
        throw new AuthenticationError('Authentication required');
      }

      const event = await db('events').where({ id }).first();
      if (!event) {
        throw new Error('Event not found');
      }

      // Check permissions
      const hasAccess = await checkCouncilAccess(user, event.council_id, db);
      if (!hasAccess && event.created_by !== user.id) {
        throw new ForbiddenError('Access denied to this event');
      }

      // Check if event has registrations
      const registrationCount = await db('event_registrations')
        .count('* as count')
        .where({ event_id: id })
        .first();

      if (parseInt(registrationCount.count) > 0) {
        throw new Error('Cannot delete event with existing registrations');
      }

      await db('events').where({ id }).del();

      // Create audit log
      await createAuditLog(
        user.id,
        'event_deleted',
        'event',
        id,
        event,
        null
      );

      return true;
    },

    registerForEvent: async (parent, { eventId }, { user, db }) => {
      if (!user) {
        throw new AuthenticationError('Authentication required');
      }

      const event = await db('events').where({ id: eventId }).first();
      if (!event) {
        throw new Error('Event not found');
      }

      if (event.status !== 'published') {
        throw new Error('Event is not open for registration');
      }

      if (new Date(event.start_datetime) <= new Date()) {
        throw new Error('Cannot register for past events');
      }

      // Check if already registered
      const existingRegistration = await db('event_registrations')
        .where({ event_id: eventId, user_id: user.id })
        .first();

      if (existingRegistration) {
        throw new Error('Already registered for this event');
      }

      // Check capacity
      if (event.max_participants) {
        const currentCount = await db('event_registrations')
          .count('* as count')
          .where({ event_id: eventId })
          .first();

        if (parseInt(currentCount.count) >= event.max_participants) {
          throw new Error('Event is at full capacity');
        }
      }

      const [registration] = await db('event_registrations').insert({
        event_id: eventId,
        user_id: user.id,
        status: event.requires_approval ? 'registered' : 'approved'
      }).returning('*');

      // Update event registered count
      await db('events')
        .where({ id: eventId })
        .increment('registered_count', 1);

      // Publish subscription
      pubsub.publish('EVENT_REGISTRATION_ADDED', { 
        eventRegistrationAdded: registration,
        eventId 
      });

      // Create audit log
      await createAuditLog(
        user.id,
        'event_registered',
        'event_registration',
        registration.id,
        null,
        { event_id: eventId }
      );

      return registration;
    },

    updateEventRegistration: async (parent, { id, input }, { user, db }) => {
      if (!user) {
        throw new AuthenticationError('Authentication required');
      }

      const registration = await db('event_registrations').where({ id }).first();
      if (!registration) {
        throw new Error('Registration not found');
      }

      // Check permissions
      const event = await db('events').where({ id: registration.event_id }).first();
      const hasAccess = await checkCouncilAccess(user, event.council_id, db);
      
      if (!hasAccess && registration.user_id !== user.id) {
        throw new ForbiddenError('Access denied to this registration');
      }

      const updateData = {};
      if (input.status) updateData.status = input.status.toLowerCase();
      if (input.notes) updateData.notes = input.notes;
      if (input.hours_logged !== undefined) updateData.hours_logged = input.hours_logged;

      // Set approval/attendance timestamps
      if (input.status === 'approved' && registration.status !== 'approved') {
        updateData.approved_at = new Date();
      }
      if (input.status === 'attended' && registration.status !== 'attended') {
        updateData.attended_at = new Date();
      }

      const [updatedRegistration] = await db('event_registrations')
        .where({ id })
        .update(updateData)
        .returning('*');

      // Create audit log
      await createAuditLog(
        user.id,
        'event_registration_updated',
        'event_registration',
        id,
        registration,
        updateData
      );

      return updatedRegistration;
    }
  },

  Subscription: {
    eventRegistrationAdded: {
      subscribe: withFilter(
        () => pubsub.asyncIterator(['EVENT_REGISTRATION_ADDED']),
        (payload, variables) => {
          return payload.eventId === variables.eventId;
        }
      )
    }
  },

  Event: {
    council: async (event, args, { db }) => {
      return await db('councils').where({ id: event.council_id }).first();
    },

    created_by: async (event, args, { db }) => {
      return await db('users').where({ id: event.created_by }).first();
    },

    requirements: (event) => {
      return JSON.parse(event.requirements || '[]');
    },

    images: (event) => {
      return JSON.parse(event.images || '[]');
    },

    registrations: async (event, args, { db }) => {
      return await db('event_registrations')
        .where({ event_id: event.id })
        .orderBy('registered_at', 'desc');
    },

    registered_count: async (event, args, { db }) => {
      const result = await db('event_registrations')
        .count('* as count')
        .where({ event_id: event.id })
        .first();

      return parseInt(result.count) || 0;
    },

    type: (event) => {
      return event.type.toUpperCase();
    },

    status: (event) => {
      return event.status.toUpperCase();
    }
  },

  EventRegistration: {
    event: async (registration, args, { db }) => {
      return await db('events').where({ id: registration.event_id }).first();
    },

    user: async (registration, args, { db }) => {
      return await db('users').where({ id: registration.user_id }).first();
    },

    additional_info: (registration) => {
      return JSON.parse(registration.additional_info || '{}');
    },

    status: (registration) => {
      return registration.status.toUpperCase();
    }
  }
};

// Helper function
const checkCouncilAccess = async (user, councilId, db) => {
  if (user.role === 'lagos_central_admin') return true;
  if (user.council_id === councilId) return true;

  const council = await db('councils').where({ id: councilId }).first();
  if (!council) return false;

  if (user.role === 'particular_council_admin' && council.parent_id === user.council_id) {
    return true;
  }

  return false;
};

module.exports = eventResolvers;
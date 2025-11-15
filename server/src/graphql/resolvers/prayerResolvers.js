const { AuthenticationError } = require('apollo-server-express');
const { createAuditLog } = require('../../middleware/audit');

const prayerResolvers = {
  Query: {
    prayerRequests: async (parent, { filters = {}, pagination = {} }, { db }) => {
      const { first = 20, after } = pagination;
      const offset = after ? parseInt(Buffer.from(after, 'base64').toString()) : 0;

      let query = db('prayer_requests')
        .select('*')
        .orderBy('created_at', 'desc')
        .limit(first)
        .offset(offset);

      // Apply filters
      if (filters.category) {
        query = query.where('category', filters.category.toLowerCase());
      }

      if (filters.status) {
        query = query.where('status', filters.status.toLowerCase());
      }

      if (filters.is_urgent !== undefined) {
        query = query.where('is_urgent', filters.is_urgent);
      }

      if (filters.council_id) {
        query = query.where('council_id', filters.council_id);
      }

      if (filters.search) {
        query = query.where(function() {
          this.where('title', 'ilike', `%${filters.search}%`)
              .orWhere('description', 'ilike', `%${filters.search}%`);
        });
      }

      const prayerRequests = await query;

      // Get total count
      let countQuery = db('prayer_requests').count('* as total');
      if (filters.category) countQuery = countQuery.where('category', filters.category.toLowerCase());
      if (filters.status) countQuery = countQuery.where('status', filters.status.toLowerCase());
      if (filters.is_urgent !== undefined) countQuery = countQuery.where('is_urgent', filters.is_urgent);
      if (filters.council_id) countQuery = countQuery.where('council_id', filters.council_id);
      if (filters.search) {
        countQuery = countQuery.where(function() {
          this.where('title', 'ilike', `%${filters.search}%`)
              .orWhere('description', 'ilike', `%${filters.search}%`);
        });
      }

      const [{ total }] = await countQuery;

      return {
        edges: prayerRequests.map((request, index) => ({
          node: request,
          cursor: Buffer.from((offset + index + 1).toString()).toString('base64')
        })),
        pageInfo: {
          hasNextPage: prayerRequests.length === first,
          hasPreviousPage: offset > 0,
          startCursor: prayerRequests.length > 0 ? Buffer.from((offset + 1).toString()).toString('base64') : null,
          endCursor: prayerRequests.length > 0 ? Buffer.from((offset + prayerRequests.length).toString()).toString('base64') : null
        },
        totalCount: parseInt(total)
      };
    }
  },

  Mutation: {
    createPrayerRequest: async (parent, { input }, { user, db }) => {
      if (!user) {
        throw new AuthenticationError('Authentication required');
      }

      const [prayerRequest] = await db('prayer_requests').insert({
        user_id: user.id,
        council_id: input.council_id,
        title: input.title,
        description: input.description,
        category: input.category.toLowerCase(),
        is_anonymous: input.is_anonymous || false,
        is_urgent: input.is_urgent || false,
        status: 'active',
        tags: JSON.stringify(input.tags || [])
      }).returning('*');

      // Create audit log
      await createAuditLog(
        user.id,
        'prayer_request_created',
        'prayer_request',
        prayerRequest.id,
        null,
        { title: input.title, category: input.category }
      );

      return prayerRequest;
    },

    updatePrayerRequest: async (parent, { id, input }, { user, db }) => {
      if (!user) {
        throw new AuthenticationError('Authentication required');
      }

      const prayerRequest = await db('prayer_requests').where({ id }).first();
      if (!prayerRequest) {
        throw new Error('Prayer request not found');
      }

      // Check if user owns the prayer request
      if (prayerRequest.user_id !== user.id) {
        throw new Error('Access denied to this prayer request');
      }

      const updateData = {};
      if (input.title) updateData.title = input.title;
      if (input.description) updateData.description = input.description;
      if (input.category) updateData.category = input.category.toLowerCase();
      if (input.is_urgent !== undefined) updateData.is_urgent = input.is_urgent;
      if (input.status) updateData.status = input.status.toLowerCase();
      if (input.tags) updateData.tags = JSON.stringify(input.tags);

      const [updatedPrayerRequest] = await db('prayer_requests')
        .where({ id })
        .update(updateData)
        .returning('*');

      // Create audit log
      await createAuditLog(
        user.id,
        'prayer_request_updated',
        'prayer_request',
        id,
        prayerRequest,
        updateData
      );

      return updatedPrayerRequest;
    },

    prayForRequest: async (parent, { id }, { user, db }) => {
      if (!user) {
        throw new AuthenticationError('Authentication required');
      }

      const prayerRequest = await db('prayer_requests').where({ id }).first();
      if (!prayerRequest) {
        throw new Error('Prayer request not found');
      }

      // Increment prayer count
      const [updatedPrayerRequest] = await db('prayer_requests')
        .where({ id })
        .increment('prayer_count', 1)
        .returning('*');

      // Create audit log
      await createAuditLog(
        user.id,
        'prayed_for_request',
        'prayer_request',
        id,
        { prayer_count: prayerRequest.prayer_count },
        { prayer_count: updatedPrayerRequest.prayer_count }
      );

      return updatedPrayerRequest;
    }
  },

  PrayerRequest: {
    user: async (prayerRequest, args, { db }) => {
      if (prayerRequest.is_anonymous) {
        return {
          id: null,
          full_name: 'Anonymous',
          role: 'anonymous'
        };
      }
      
      return await db('users')
        .select('id', 'full_name', 'role')
        .where({ id: prayerRequest.user_id })
        .first();
    },

    council: async (prayerRequest, args, { db }) => {
      if (!prayerRequest.council_id) return null;
      
      return await db('councils').where({ id: prayerRequest.council_id }).first();
    },

    tags: (prayerRequest) => {
      return JSON.parse(prayerRequest.tags || '[]');
    },

    category: (prayerRequest) => {
      return prayerRequest.category.toUpperCase();
    },

    status: (prayerRequest) => {
      return prayerRequest.status.toUpperCase();
    }
  }
};

module.exports = prayerResolvers;
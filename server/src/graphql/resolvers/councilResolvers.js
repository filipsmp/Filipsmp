const { AuthenticationError, ForbiddenError } = require('apollo-server-express');
const { createAuditLog } = require('../../middleware/audit');

const councilResolvers = {
  Query: {
    councils: async (parent, { filters = {}, pagination = {} }, { user, db }) => {
      const { first = 20, after } = pagination;
      const offset = after ? parseInt(Buffer.from(after, 'base64').toString()) : 0;

      let query = db('councils')
        .select('*')
        .where('is_active', true)
        .orderBy('created_at', 'desc')
        .limit(first)
        .offset(offset);

      // Apply filters
      if (filters.type) {
        query = query.where('type', filters.type.toLowerCase());
      }

      if (filters.parent_id) {
        query = query.where('parent_id', filters.parent_id);
      }

      if (filters.state) {
        query = query.where('state', 'ilike', `%${filters.state}%`);
      }

      if (filters.is_verified !== undefined) {
        query = query.where('is_verified', filters.is_verified);
      }

      if (filters.search) {
        query = query.where(function() {
          this.where('name', 'ilike', `%${filters.search}%`)
              .orWhere('address', 'ilike', `%${filters.search}%`);
        });
      }

      // Apply role-based filtering
      if (user && user.role === 'particular_council_admin') {
        query = query.where(function() {
          this.where('id', user.council_id)
              .orWhere('parent_id', user.council_id);
        });
      } else if (user && user.role.startsWith('conference_')) {
        const userCouncil = await db('councils').where({ id: user.council_id }).first();
        query = query.where(function() {
          this.where('id', user.council_id);
          if (userCouncil && userCouncil.parent_id) {
            this.orWhere('id', userCouncil.parent_id);
          }
        });
      }

      const councils = await query;

      // Get total count with same filters
      let countQuery = db('councils').count('* as total').where('is_active', true);
      if (filters.type) countQuery = countQuery.where('type', filters.type.toLowerCase());
      if (filters.parent_id) countQuery = countQuery.where('parent_id', filters.parent_id);
      if (filters.state) countQuery = countQuery.where('state', 'ilike', `%${filters.state}%`);
      if (filters.is_verified !== undefined) countQuery = countQuery.where('is_verified', filters.is_verified);
      if (filters.search) {
        countQuery = countQuery.where(function() {
          this.where('name', 'ilike', `%${filters.search}%`)
              .orWhere('address', 'ilike', `%${filters.search}%`);
        });
      }

      const [{ total }] = await countQuery;

      return {
        edges: councils.map((council, index) => ({
          node: council,
          cursor: Buffer.from((offset + index + 1).toString()).toString('base64')
        })),
        pageInfo: {
          hasNextPage: councils.length === first,
          hasPreviousPage: offset > 0,
          startCursor: councils.length > 0 ? Buffer.from((offset + 1).toString()).toString('base64') : null,
          endCursor: councils.length > 0 ? Buffer.from((offset + councils.length).toString()).toString('base64') : null
        },
        totalCount: parseInt(total)
      };
    },

    council: async (parent, { id }, { db }) => {
      return await db('councils')
        .where({ id, is_active: true })
        .first();
    },

    councilHierarchy: async (parent, args, { db }) => {
      // Get Lagos Central Council
      const lagosCouncil = await db('councils')
        .where({ type: 'lagos_central', is_active: true })
        .first();

      if (!lagosCouncil) return [];

      // Build hierarchy tree
      const hierarchy = await buildCouncilHierarchy(lagosCouncil.id, db);
      return [hierarchy];
    }
  },

  Mutation: {
    createCouncil: async (parent, { input }, { user, db }) => {
      if (!user) {
        throw new AuthenticationError('Authentication required');
      }

      // Check permissions
      if (!['lagos_central_admin', 'particular_council_admin'].includes(user.role)) {
        throw new ForbiddenError('Insufficient permissions to create councils');
      }

      // Validate parent council if provided
      if (input.parent_id) {
        const parentCouncil = await db('councils')
          .where({ id: input.parent_id, is_active: true })
          .first();

        if (!parentCouncil) {
          throw new Error('Invalid parent council');
        }

        // Validate hierarchy rules
        if (input.type === 'particular' && parentCouncil.type !== 'lagos_central') {
          throw new Error('Particular councils can only be created under Lagos Central Council');
        }

        if (input.type === 'conference' && parentCouncil.type !== 'particular') {
          throw new Error('Conferences can only be created under Particular Councils');
        }
      }

      // Create council
      const [council] = await db('councils').insert({
        name: input.name,
        type: input.type.toLowerCase(),
        parent_id: input.parent_id,
        state: input.state,
        address: input.address,
        phone: input.phone,
        email: input.email,
        description: input.description,
        latitude: input.latitude,
        longitude: input.longitude,
        officers: JSON.stringify(input.officers || []),
        is_verified: false,
        is_active: true
      }).returning('*');

      // Create audit log
      await createAuditLog(
        user.id,
        'council_created',
        'council',
        council.id,
        null,
        { name: input.name, type: input.type }
      );

      return council;
    },

    updateCouncil: async (parent, { id, input }, { user, db }) => {
      if (!user) {
        throw new AuthenticationError('Authentication required');
      }

      const council = await db('councils').where({ id }).first();
      if (!council) {
        throw new Error('Council not found');
      }

      // Check permissions
      const hasAccess = await checkCouncilAccess(user, id, db);
      if (!hasAccess) {
        throw new ForbiddenError('Access denied to this council');
      }

      const updateData = {};
      if (input.name) updateData.name = input.name;
      if (input.address) updateData.address = input.address;
      if (input.phone) updateData.phone = input.phone;
      if (input.email) updateData.email = input.email;
      if (input.description) updateData.description = input.description;
      if (input.latitude !== undefined) updateData.latitude = input.latitude;
      if (input.longitude !== undefined) updateData.longitude = input.longitude;
      if (input.officers) updateData.officers = JSON.stringify(input.officers);

      const [updatedCouncil] = await db('councils')
        .where({ id })
        .update(updateData)
        .returning('*');

      // Create audit log
      await createAuditLog(
        user.id,
        'council_updated',
        'council',
        id,
        council,
        updateData
      );

      return updatedCouncil;
    },

    verifyCouncil: async (parent, { id }, { user, db }) => {
      if (!user) {
        throw new AuthenticationError('Authentication required');
      }

      // Only Lagos Central Admin can verify councils
      if (user.role !== 'lagos_central_admin') {
        throw new ForbiddenError('Only Lagos Central Admin can verify councils');
      }

      const [verifiedCouncil] = await db('councils')
        .where({ id })
        .update({ is_verified: true })
        .returning('*');

      if (!verifiedCouncil) {
        throw new Error('Council not found');
      }

      // Create audit log
      await createAuditLog(
        user.id,
        'council_verified',
        'council',
        id,
        { is_verified: false },
        { is_verified: true }
      );

      return verifiedCouncil;
    }
  },

  Council: {
    parent: async (council, args, { db }) => {
      if (!council.parent_id) return null;
      
      return await db('councils')
        .where({ id: council.parent_id })
        .first();
    },

    children: async (council, args, { db }) => {
      return await db('councils')
        .where({ parent_id: council.id, is_active: true })
        .orderBy('name');
    },

    bank_accounts: (council) => {
      return JSON.parse(council.bank_accounts || '[]');
    },

    officers: (council) => {
      return JSON.parse(council.officers || '[]');
    },

    projects: async (council, args, { db }) => {
      return await db('projects')
        .where({ council_id: council.id })
        .orderBy('created_at', 'desc');
    },

    events: async (council, args, { db }) => {
      return await db('events')
        .where({ council_id: council.id })
        .orderBy('start_datetime', 'desc');
    },

    members_count: async (council, args, { db }) => {
      const result = await db('users')
        .count('* as count')
        .where({ council_id: council.id, is_active: true })
        .first();

      return parseInt(result.count) || 0;
    },

    total_donations: async (council, args, { db }) => {
      const result = await db('donations')
        .sum('amount as total')
        .where({ council_id: council.id, status: 'successful' })
        .first();

      return parseFloat(result.total) || 0;
    },

    active_projects_count: async (council, args, { db }) => {
      const result = await db('projects')
        .count('* as count')
        .where({ council_id: council.id, status: 'active' })
        .first();

      return parseInt(result.count) || 0;
    },

    type: (council) => {
      return council.type.toUpperCase();
    }
  }
};

// Helper functions
const buildCouncilHierarchy = async (councilId, db) => {
  const council = await db('councils').where({ id: councilId }).first();
  if (!council) return null;

  const children = await db('councils')
    .where({ parent_id: councilId, is_active: true })
    .orderBy('name');

  const childHierarchies = await Promise.all(
    children.map(child => buildCouncilHierarchy(child.id, db))
  );

  return {
    ...council,
    children: childHierarchies.filter(Boolean)
  };
};

const checkCouncilAccess = async (user, councilId, db) => {
  // Lagos Central Admin has access to everything
  if (user.role === 'lagos_central_admin') {
    return true;
  }

  // Direct council access
  if (user.council_id === councilId) {
    return true;
  }

  // Check hierarchy access
  const council = await db('councils').where({ id: councilId }).first();
  if (!council) return false;

  // Particular council admin can access their conferences
  if (user.role === 'particular_council_admin' && council.parent_id === user.council_id) {
    return true;
  }

  return false;
};

module.exports = councilResolvers;
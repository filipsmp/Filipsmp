const bcrypt = require('bcryptjs');
const { AuthenticationError, ForbiddenError } = require('apollo-server-express');
const { createAuditLog } = require('../../middleware/audit');

const userResolvers = {
  Query: {
    me: async (parent, args, { user, db }) => {
      if (!user) {
        throw new AuthenticationError('Authentication required');
      }

      const userData = await db('users')
        .select('*')
        .where({ id: user.id })
        .first();

      return userData;
    },

    users: async (parent, { filters = {}, pagination = {} }, { user, db }) => {
      if (!user) {
        throw new AuthenticationError('Authentication required');
      }

      // Check permissions
      if (!['lagos_central_admin', 'particular_council_admin'].includes(user.role)) {
        throw new ForbiddenError('Insufficient permissions');
      }

      const { first = 20, after } = pagination;
      const offset = after ? parseInt(Buffer.from(after, 'base64').toString()) : 0;

      let query = db('users')
        .select('*')
        .where('is_active', true)
        .orderBy('created_at', 'desc')
        .limit(first)
        .offset(offset);

      // Apply filters
      if (filters.role) {
        query = query.where('role', filters.role.toLowerCase());
      }

      if (filters.council_id) {
        query = query.where('council_id', filters.council_id);
      }

      if (filters.is_verified !== undefined) {
        query = query.where('is_verified', filters.is_verified);
      }

      if (filters.search) {
        query = query.where(function() {
          this.where('full_name', 'ilike', `%${filters.search}%`)
              .orWhere('email', 'ilike', `%${filters.search}%`);
        });
      }

      // Apply role-based filtering
      if (user.role === 'particular_council_admin') {
        // Can only see users in their council and child conferences
        const accessibleCouncils = await getAccessibleCouncils(user, db);
        query = query.whereIn('council_id', accessibleCouncils);
      }

      const users = await query;

      // Get total count
      let countQuery = db('users').count('* as total').where('is_active', true);
      if (filters.role) countQuery = countQuery.where('role', filters.role.toLowerCase());
      if (filters.council_id) countQuery = countQuery.where('council_id', filters.council_id);
      if (filters.is_verified !== undefined) countQuery = countQuery.where('is_verified', filters.is_verified);
      if (filters.search) {
        countQuery = countQuery.where(function() {
          this.where('full_name', 'ilike', `%${filters.search}%`)
              .orWhere('email', 'ilike', `%${filters.search}%`);
        });
      }
      if (user.role === 'particular_council_admin') {
        const accessibleCouncils = await getAccessibleCouncils(user, db);
        countQuery = countQuery.whereIn('council_id', accessibleCouncils);
      }

      const [{ total }] = await countQuery;

      return {
        edges: users.map((user, index) => ({
          node: user,
          cursor: Buffer.from((offset + index + 1).toString()).toString('base64')
        })),
        pageInfo: {
          hasNextPage: users.length === first,
          hasPreviousPage: offset > 0,
          startCursor: users.length > 0 ? Buffer.from((offset + 1).toString()).toString('base64') : null,
          endCursor: users.length > 0 ? Buffer.from((offset + users.length).toString()).toString('base64') : null
        },
        totalCount: parseInt(total)
      };
    }
  },

  Mutation: {
    updateProfile: async (parent, { input }, { user, db }) => {
      if (!user) {
        throw new AuthenticationError('Authentication required');
      }

      const updateData = {};
      
      if (input.full_name) updateData.full_name = input.full_name;
      if (input.phone) updateData.phone = input.phone;
      if (input.profile_data) {
        updateData.profile_data = db.raw(`
          COALESCE(profile_data, '{}')::jsonb || ?::jsonb
        `, [JSON.stringify(input.profile_data)]);
      }

      const [updatedUser] = await db('users')
        .where({ id: user.id })
        .update(updateData)
        .returning('*');

      // Create audit log
      await createAuditLog(
        user.id,
        'profile_updated',
        'user',
        user.id,
        null,
        input
      );

      return updatedUser;
    },

    changePassword: async (parent, { input }, { user, db }) => {
      if (!user) {
        throw new AuthenticationError('Authentication required');
      }

      const { current_password, new_password } = input;

      // Get current user data
      const userData = await db('users').where({ id: user.id }).first();

      // Verify current password
      const isValidPassword = await bcrypt.compare(current_password, userData.password_hash);
      if (!isValidPassword) {
        throw new Error('Current password is incorrect');
      }

      // Hash new password
      const password_hash = await bcrypt.hash(new_password, parseInt(process.env.BCRYPT_ROUNDS) || 12);

      // Update password
      await db('users')
        .where({ id: user.id })
        .update({ password_hash });

      // Create audit log
      await createAuditLog(
        user.id,
        'password_changed',
        'user',
        user.id,
        null,
        null
      );

      return true;
    }
  },

  User: {
    council: async (user, args, { db }) => {
      if (!user.council_id) return null;
      
      return await db('councils')
        .where({ id: user.council_id })
        .first();
    },

    badges: async (user, args, { db }) => {
      return await db('user_badges')
        .select('user_badges.*', 'volunteer_badges.*')
        .join('volunteer_badges', 'user_badges.badge_id', 'volunteer_badges.id')
        .where('user_badges.user_id', user.id)
        .orderBy('user_badges.earned_at', 'desc');
    },

    volunteer_hours: async (user, args, { db }) => {
      const result = await db('event_registrations')
        .sum('hours_logged as total_hours')
        .where({ user_id: user.id, status: 'attended' })
        .first();

      return parseFloat(result.total_hours) || 0;
    },

    donations_count: async (user, args, { db }) => {
      const result = await db('donations')
        .count('* as count')
        .where({ donor_id: user.id, status: 'successful' })
        .first();

      return parseInt(result.count) || 0;
    },

    events_attended: async (user, args, { db }) => {
      const result = await db('event_registrations')
        .count('* as count')
        .where({ user_id: user.id, status: 'attended' })
        .first();

      return parseInt(result.count) || 0;
    },

    role: (user) => {
      return user.role.toUpperCase();
    }
  }
};

// Helper function to get accessible councils for a user
const getAccessibleCouncils = async (user, db) => {
  if (user.role === 'lagos_central_admin') {
    const councils = await db('councils').select('id').where('is_active', true);
    return councils.map(c => c.id);
  }

  if (user.role === 'particular_council_admin') {
    const councils = await db('councils')
      .select('id')
      .where('is_active', true)
      .andWhere(function() {
        this.where('id', user.council_id)
            .orWhere('parent_id', user.council_id);
      });
    return councils.map(c => c.id);
  }

  return [user.council_id].filter(Boolean);
};

module.exports = userResolvers;
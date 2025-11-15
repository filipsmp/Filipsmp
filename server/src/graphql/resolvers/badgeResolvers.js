const { AuthenticationError, ForbiddenError } = require('apollo-server-express');
const { createAuditLog } = require('../../middleware/audit');

const badgeResolvers = {
  Query: {
    volunteerBadges: async (parent, args, { db }) => {
      return await db('volunteer_badges')
        .where('is_active', true)
        .orderBy('category')
        .orderBy('points_value', 'desc');
    },

    userBadges: async (parent, { userId }, { user, db }) => {
      if (!user) {
        throw new AuthenticationError('Authentication required');
      }

      // Users can only see their own badges unless they're admin
      if (userId !== user.id && !['lagos_central_admin', 'particular_council_admin'].includes(user.role)) {
        throw new ForbiddenError('Access denied');
      }

      return await db('user_badges')
        .select(
          'user_badges.*',
          'volunteer_badges.name as badge_name',
          'volunteer_badges.description as badge_description',
          'volunteer_badges.icon_url as badge_icon_url',
          'volunteer_badges.color as badge_color',
          'volunteer_badges.category as badge_category',
          'volunteer_badges.points_value as badge_points_value'
        )
        .join('volunteer_badges', 'user_badges.badge_id', 'volunteer_badges.id')
        .where('user_badges.user_id', userId)
        .orderBy('user_badges.earned_at', 'desc');
    }
  },

  Mutation: {
    awardBadge: async (parent, { userId, badgeId, context }, { user, db }) => {
      if (!user) {
        throw new AuthenticationError('Authentication required');
      }

      // Only admins can award badges
      if (!['lagos_central_admin', 'particular_council_admin'].includes(user.role)) {
        throw new ForbiddenError('Insufficient permissions to award badges');
      }

      // Check if user exists
      const targetUser = await db('users').where({ id: userId }).first();
      if (!targetUser) {
        throw new Error('User not found');
      }

      // Check if badge exists
      const badge = await db('volunteer_badges').where({ id: badgeId, is_active: true }).first();
      if (!badge) {
        throw new Error('Badge not found or inactive');
      }

      // Check if user already has this badge
      const existingBadge = await db('user_badges')
        .where({ user_id: userId, badge_id: badgeId })
        .first();

      if (existingBadge) {
        throw new Error('User already has this badge');
      }

      // Award the badge
      const [userBadge] = await db('user_badges').insert({
        user_id: userId,
        badge_id: badgeId,
        earning_context: JSON.stringify(context || {}),
        notes: `Awarded by ${user.full_name}`
      }).returning('*');

      // Update badge earned count
      await db('volunteer_badges')
        .where({ id: badgeId })
        .increment('earned_count', 1);

      // Create audit log
      await createAuditLog(
        user.id,
        'badge_awarded',
        'user_badge',
        userBadge.id,
        null,
        { user_id: userId, badge_id: badgeId, badge_name: badge.name }
      );

      return userBadge;
    }
  },

  VolunteerBadge: {
    earned_count: async (badge, args, { db }) => {
      const result = await db('user_badges')
        .count('* as count')
        .where({ badge_id: badge.id })
        .first();

      return parseInt(result.count) || 0;
    },

    criteria: (badge) => {
      return JSON.parse(badge.criteria || '{}');
    },

    category: (badge) => {
      return badge.category.toUpperCase();
    }
  },

  UserBadge: {
    user: async (userBadge, args, { db }) => {
      return await db('users')
        .select('id', 'full_name', 'role')
        .where({ id: userBadge.user_id })
        .first();
    },

    badge: async (userBadge, args, { db }) => {
      return await db('volunteer_badges').where({ id: userBadge.badge_id }).first();
    },

    earning_context: (userBadge) => {
      return JSON.parse(userBadge.earning_context || '{}');
    }
  }
};

// Function to automatically check and award badges based on user activity
const checkAndAwardBadges = async (userId, activityType, activityData, db) => {
  try {
    const user = await db('users').where({ id: userId }).first();
    if (!user) return;

    // Get all active badges
    const badges = await db('volunteer_badges').where('is_active', true);

    for (const badge of badges) {
      const criteria = JSON.parse(badge.criteria || '{}');
      
      // Check if user already has this badge
      const existingBadge = await db('user_badges')
        .where({ user_id: userId, badge_id: badge.id })
        .first();

      if (existingBadge) continue;

      // Check if user meets criteria
      const meetsCriteria = await evaluateBadgeCriteria(userId, badge, criteria, activityType, activityData, db);
      
      if (meetsCriteria) {
        // Award the badge
        await db('user_badges').insert({
          user_id: userId,
          badge_id: badge.id,
          earning_context: JSON.stringify({
            activity_type: activityType,
            activity_data: activityData,
            auto_awarded: true
          }),
          notes: 'Automatically awarded based on activity'
        });

        // Update badge earned count
        await db('volunteer_badges')
          .where({ id: badge.id })
          .increment('earned_count', 1);

        // Create audit log
        await createAuditLog(
          userId,
          'badge_auto_awarded',
          'user_badge',
          badge.id,
          null,
          { badge_name: badge.name, activity_type: activityType }
        );
      }
    }
  } catch (error) {
    console.error('Error checking and awarding badges:', error);
  }
};

const evaluateBadgeCriteria = async (userId, badge, criteria, activityType, activityData, db) => {
  try {
    switch (badge.category) {
      case 'hours_milestone':
        if (criteria.required_hours) {
          const result = await db('event_registrations')
            .sum('hours_logged as total_hours')
            .where({ user_id: userId, status: 'attended' })
            .first();
          
          const totalHours = parseFloat(result.total_hours) || 0;
          return totalHours >= criteria.required_hours;
        }
        break;

      case 'event_participation':
        if (criteria.required_events) {
          const result = await db('event_registrations')
            .count('* as count')
            .where({ user_id: userId, status: 'attended' })
            .first();
          
          const eventCount = parseInt(result.count) || 0;
          return eventCount >= criteria.required_events;
        }
        break;

      case 'fundraising':
        if (criteria.required_amount) {
          const result = await db('donations')
            .sum('amount as total')
            .where({ donor_id: userId, status: 'successful' })
            .first();
          
          const totalDonated = parseFloat(result.total) || 0;
          return totalDonated >= criteria.required_amount;
        }
        break;

      case 'leadership':
        if (criteria.required_role) {
          const user = await db('users').where({ id: userId }).first();
          return user && criteria.required_role.includes(user.role);
        }
        break;

      case 'community_service':
        if (criteria.required_projects) {
          const result = await db('projects')
            .count('* as count')
            .where({ created_by: userId, status: 'completed' })
            .first();
          
          const projectCount = parseInt(result.count) || 0;
          return projectCount >= criteria.required_projects;
        }
        break;

      default:
        return false;
    }

    return false;
  } catch (error) {
    console.error('Error evaluating badge criteria:', error);
    return false;
  }
};

module.exports = { ...badgeResolvers, checkAndAwardBadges };
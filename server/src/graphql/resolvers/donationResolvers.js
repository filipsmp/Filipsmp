const { AuthenticationError } = require('apollo-server-express');
const { withFilter } = require('graphql-subscriptions');
const { PubSub } = require('graphql-subscriptions');

const pubsub = new PubSub();

const donationResolvers = {
  Query: {
    donations: async (parent, { filters = {}, pagination = {} }, { user, db }) => {
      const { first = 20, after } = pagination;
      const offset = after ? parseInt(Buffer.from(after, 'base64').toString()) : 0;

      let query = db('donations')
        .select('*')
        .orderBy('created_at', 'desc')
        .limit(first)
        .offset(offset);

      // Apply filters
      if (filters.donor_id) {
        query = query.where('donor_id', filters.donor_id);
      }

      if (filters.project_id) {
        query = query.where('project_id', filters.project_id);
      }

      if (filters.council_id) {
        query = query.where('council_id', filters.council_id);
      }

      if (filters.status) {
        query = query.where('status', filters.status.toLowerCase());
      }

      if (filters.payment_method) {
        query = query.where('payment_method', filters.payment_method.toLowerCase());
      }

      if (filters.is_anonymous !== undefined) {
        query = query.where('is_anonymous', filters.is_anonymous);
      }

      if (filters.date_from) {
        query = query.where('created_at', '>=', filters.date_from);
      }

      if (filters.date_to) {
        query = query.where('created_at', '<=', filters.date_to);
      }

      // Apply user-based filtering
      if (user && !['lagos_central_admin', 'particular_council_admin'].includes(user.role)) {
        query = query.where('donor_id', user.id);
      }

      const donations = await query;

      // Get total count
      let countQuery = db('donations').count('* as total');
      if (filters.donor_id) countQuery = countQuery.where('donor_id', filters.donor_id);
      if (filters.project_id) countQuery = countQuery.where('project_id', filters.project_id);
      if (filters.council_id) countQuery = countQuery.where('council_id', filters.council_id);
      if (filters.status) countQuery = countQuery.where('status', filters.status.toLowerCase());
      if (filters.payment_method) countQuery = countQuery.where('payment_method', filters.payment_method.toLowerCase());
      if (filters.is_anonymous !== undefined) countQuery = countQuery.where('is_anonymous', filters.is_anonymous);
      if (filters.date_from) countQuery = countQuery.where('created_at', '>=', filters.date_from);
      if (filters.date_to) countQuery = countQuery.where('created_at', '<=', filters.date_to);
      if (user && !['lagos_central_admin', 'particular_council_admin'].includes(user.role)) {
        countQuery = countQuery.where('donor_id', user.id);
      }

      const [{ total }] = await countQuery;

      return {
        edges: donations.map((donation, index) => ({
          node: donation,
          cursor: Buffer.from((offset + index + 1).toString()).toString('base64')
        })),
        pageInfo: {
          hasNextPage: donations.length === first,
          hasPreviousPage: offset > 0,
          startCursor: donations.length > 0 ? Buffer.from((offset + 1).toString()).toString('base64') : null,
          endCursor: donations.length > 0 ? Buffer.from((offset + donations.length).toString()).toString('base64') : null
        },
        totalCount: parseInt(total)
      };
    },

    donation: async (parent, { id }, { user, db }) => {
      const donation = await db('donations').where({ id }).first();
      
      if (!donation) return null;

      // Check access permissions
      if (user && !['lagos_central_admin', 'particular_council_admin'].includes(user.role)) {
        if (donation.donor_id !== user.id) {
          return null; // Hide donation details from unauthorized users
        }
      }

      return donation;
    },

    donationStats: async (parent, { councilId, projectId, timeframe = 'all' }, { user, db }) => {
      if (!user) {
        throw new AuthenticationError('Authentication required');
      }

      let query = db('donations').where('status', 'successful');

      if (councilId) {
        query = query.where('council_id', councilId);
      }

      if (projectId) {
        query = query.where('project_id', projectId);
      }

      // Apply timeframe filter
      if (timeframe !== 'all') {
        const now = new Date();
        let startDate;

        switch (timeframe) {
          case 'week':
            startDate = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
            break;
          case 'month':
            startDate = new Date(now.getFullYear(), now.getMonth(), 1);
            break;
          case 'quarter':
            const quarter = Math.floor(now.getMonth() / 3);
            startDate = new Date(now.getFullYear(), quarter * 3, 1);
            break;
          case 'year':
            startDate = new Date(now.getFullYear(), 0, 1);
            break;
        }

        if (startDate) {
          query = query.where('payment_date', '>=', startDate);
        }
      }

      // Get basic stats
      const basicStats = await query.clone()
        .select(
          db.raw('SUM(amount) as total_amount'),
          db.raw('COUNT(*) as total_count'),
          db.raw('AVG(amount) as average_amount')
        )
        .first();

      // Get top donors (non-anonymous only)
      const topDonors = await query.clone()
        .select(
          'donor_name',
          db.raw('SUM(amount) as total_amount'),
          db.raw('COUNT(*) as donation_count')
        )
        .where('is_anonymous', false)
        .whereNotNull('donor_name')
        .groupBy('donor_name')
        .orderBy('total_amount', 'desc')
        .limit(10);

      // Get monthly trends
      const monthlyTrends = await query.clone()
        .select(
          db.raw("TO_CHAR(payment_date, 'YYYY-MM') as month"),
          db.raw('SUM(amount) as amount'),
          db.raw('COUNT(*) as count')
        )
        .whereNotNull('payment_date')
        .groupBy(db.raw("TO_CHAR(payment_date, 'YYYY-MM')"))
        .orderBy('month', 'desc')
        .limit(12);

      // Get payment method breakdown
      const paymentMethodStats = await query.clone()
        .select(
          'payment_method',
          db.raw('SUM(amount) as amount'),
          db.raw('COUNT(*) as count')
        )
        .groupBy('payment_method')
        .orderBy('amount', 'desc');

      const totalAmount = parseFloat(basicStats.total_amount) || 0;
      const paymentMethodBreakdown = paymentMethodStats.map(stat => ({
        method: stat.payment_method.toUpperCase(),
        amount: parseFloat(stat.amount),
        count: parseInt(stat.count),
        percentage: totalAmount > 0 ? (parseFloat(stat.amount) / totalAmount) * 100 : 0
      }));

      return {
        total_amount: totalAmount,
        total_count: parseInt(basicStats.total_count) || 0,
        average_amount: parseFloat(basicStats.average_amount) || 0,
        top_donors: topDonors.map(donor => ({
          donor_name: donor.donor_name,
          total_amount: parseFloat(donor.total_amount),
          donation_count: parseInt(donor.donation_count)
        })),
        monthly_trends: monthlyTrends.map(trend => ({
          month: trend.month,
          amount: parseFloat(trend.amount),
          count: parseInt(trend.count)
        })),
        payment_method_breakdown: paymentMethodBreakdown
      };
    }
  },

  Subscription: {
    donationReceived: {
      subscribe: withFilter(
        () => pubsub.asyncIterator(['DONATION_RECEIVED']),
        (payload, variables) => {
          if (!variables.councilId) return true;
          return payload.donationReceived.council_id === variables.councilId;
        }
      )
    }
  },

  Donation: {
    donor: async (donation, args, { db }) => {
      if (!donation.donor_id || donation.is_anonymous) return null;
      
      return await db('users')
        .select('id', 'full_name', 'email')
        .where({ id: donation.donor_id })
        .first();
    },

    project: async (donation, args, { db }) => {
      if (!donation.project_id) return null;
      
      return await db('projects').where({ id: donation.project_id }).first();
    },

    council: async (donation, args, { db }) => {
      return await db('councils').where({ id: donation.council_id }).first();
    },

    payment_metadata: (donation) => {
      return JSON.parse(donation.payment_metadata || '{}');
    },

    payment_method: (donation) => {
      return donation.payment_method.toUpperCase();
    },

    status: (donation) => {
      return donation.status.toUpperCase();
    },

    recurring_frequency: (donation) => {
      return donation.recurring_frequency ? donation.recurring_frequency.toUpperCase() : null;
    }
  }
};

// Function to publish donation received event
const publishDonationReceived = (donation) => {
  pubsub.publish('DONATION_RECEIVED', { donationReceived: donation });
};

module.exports = { ...donationResolvers, publishDonationReceived };
const { AuthenticationError } = require('apollo-server-express');

const analyticsResolvers = {
  Query: {
    dashboardStats: async (parent, { councilId }, { user, db }) => {
      if (!user) {
        throw new AuthenticationError('Authentication required');
      }

      // Determine scope based on user role and councilId
      let councilFilter = {};
      if (councilId) {
        // Check access to specific council
        const hasAccess = await checkCouncilAccess(user, councilId, db);
        if (!hasAccess) {
          throw new ForbiddenError('Access denied to this council');
        }
        councilFilter = { council_id: councilId };
      } else {
        // Use user's accessible councils
        const accessibleCouncils = await getUserAccessibleCouncils(user, db);
        if (accessibleCouncils.length === 0) {
          return getEmptyDashboardStats();
        }
        councilFilter = accessibleCouncils.length === 1 
          ? { council_id: accessibleCouncils[0] }
          : {};
      }

      // Get total donations
      let donationQuery = db('donations').where('status', 'successful');
      if (councilFilter.council_id) {
        donationQuery = donationQuery.where('council_id', councilFilter.council_id);
      } else if (!councilId && user.role !== 'lagos_central_admin') {
        const accessibleCouncils = await getUserAccessibleCouncils(user, db);
        donationQuery = donationQuery.whereIn('council_id', accessibleCouncils);
      }

      const donationStats = await donationQuery
        .select(db.raw('SUM(amount) as total_donations'))
        .first();

      // Get total projects
      let projectQuery = db('projects');
      if (councilFilter.council_id) {
        projectQuery = projectQuery.where('council_id', councilFilter.council_id);
      } else if (!councilId && user.role !== 'lagos_central_admin') {
        const accessibleCouncils = await getUserAccessibleCouncils(user, db);
        projectQuery = projectQuery.whereIn('council_id', accessibleCouncils);
      }

      const projectStats = await projectQuery
        .select(db.raw('COUNT(*) as total_projects'))
        .first();

      // Get active volunteers
      let volunteerQuery = db('users').where('is_active', true);
      if (councilFilter.council_id) {
        volunteerQuery = volunteerQuery.where('council_id', councilFilter.council_id);
      } else if (!councilId && user.role !== 'lagos_central_admin') {
        const accessibleCouncils = await getUserAccessibleCouncils(user, db);
        volunteerQuery = volunteerQuery.whereIn('council_id', accessibleCouncils);
      }

      const volunteerStats = await volunteerQuery
        .select(db.raw('COUNT(*) as active_volunteers'))
        .first();

      // Get upcoming events
      let eventQuery = db('events')
        .where('status', 'published')
        .where('start_datetime', '>', new Date());
      
      if (councilFilter.council_id) {
        eventQuery = eventQuery.where('council_id', councilFilter.council_id);
      } else if (!councilId && user.role !== 'lagos_central_admin') {
        const accessibleCouncils = await getUserAccessibleCouncils(user, db);
        eventQuery = eventQuery.whereIn('council_id', accessibleCouncils);
      }

      const eventStats = await eventQuery
        .select(db.raw('COUNT(*) as upcoming_events'))
        .first();

      // Get recent activities (last 10)
      const recentActivities = await getRecentActivities(user, councilFilter, db);

      // Get donation trends (last 12 months)
      const donationTrends = await getDonationTrends(user, councilFilter, db);

      // Get project categories breakdown
      const projectCategories = await getProjectCategoriesStats(user, councilFilter, db);

      return {
        total_donations: parseFloat(donationStats.total_donations) || 0,
        total_projects: parseInt(projectStats.total_projects) || 0,
        active_volunteers: parseInt(volunteerStats.active_volunteers) || 0,
        upcoming_events: parseInt(eventStats.upcoming_events) || 0,
        recent_activities: recentActivities,
        donation_trends: donationTrends,
        project_categories: projectCategories
      };
    },

    impactMetrics: async (parent, { councilId, timeframe = 'all' }, { user, db }) => {
      if (!user) {
        throw new AuthenticationError('Authentication required');
      }

      // Determine scope and timeframe
      let councilFilter = {};
      let dateFilter = {};

      if (councilId) {
        const hasAccess = await checkCouncilAccess(user, councilId, db);
        if (!hasAccess) {
          throw new ForbiddenError('Access denied to this council');
        }
        councilFilter = { council_id: councilId };
      }

      // Apply timeframe filter
      if (timeframe !== 'all') {
        const now = new Date();
        let startDate;

        switch (timeframe) {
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
          dateFilter = { created_at: ['>=', startDate] };
        }
      }

      // Get beneficiaries reached
      let beneficiariesQuery = db('projects').where('status', 'completed');
      if (councilFilter.council_id) {
        beneficiariesQuery = beneficiariesQuery.where('council_id', councilFilter.council_id);
      }
      if (dateFilter.created_at) {
        beneficiariesQuery = beneficiariesQuery.where('created_at', dateFilter.created_at[0], dateFilter.created_at[1]);
      }

      const beneficiariesStats = await beneficiariesQuery
        .select(db.raw('SUM(beneficiaries_count) as beneficiaries_reached'))
        .first();

      // Get funds distributed
      let fundsQuery = db('donations').where('status', 'successful');
      if (councilFilter.council_id) {
        fundsQuery = fundsQuery.where('council_id', councilFilter.council_id);
      }
      if (dateFilter.created_at) {
        fundsQuery = fundsQuery.where('payment_date', dateFilter.created_at[0], dateFilter.created_at[1]);
      }

      const fundsStats = await fundsQuery
        .select(db.raw('SUM(amount) as funds_distributed'))
        .first();

      // Get volunteer hours
      let hoursQuery = db('event_registrations').where('status', 'attended');
      if (councilFilter.council_id) {
        hoursQuery = hoursQuery
          .join('events', 'event_registrations.event_id', 'events.id')
          .where('events.council_id', councilFilter.council_id);
      }
      if (dateFilter.created_at) {
        hoursQuery = hoursQuery.where('event_registrations.attended_at', dateFilter.created_at[0], dateFilter.created_at[1]);
      }

      const hoursStats = await hoursQuery
        .select(db.raw('SUM(event_registrations.hours_logged) as volunteer_hours'))
        .first();

      // Get projects completed
      let completedProjectsQuery = db('projects').where('status', 'completed');
      if (councilFilter.council_id) {
        completedProjectsQuery = completedProjectsQuery.where('council_id', councilFilter.council_id);
      }
      if (dateFilter.created_at) {
        completedProjectsQuery = completedProjectsQuery.where('updated_at', dateFilter.created_at[0], dateFilter.created_at[1]);
      }

      const completedProjectsStats = await completedProjectsQuery
        .select(db.raw('COUNT(*) as projects_completed'))
        .first();

      // Get communities served (unique councils with completed projects)
      let communitiesQuery = db('projects')
        .distinct('council_id')
        .where('status', 'completed');
      
      if (councilFilter.council_id) {
        communitiesQuery = communitiesQuery.where('council_id', councilFilter.council_id);
      }
      if (dateFilter.created_at) {
        communitiesQuery = communitiesQuery.where('updated_at', dateFilter.created_at[0], dateFilter.created_at[1]);
      }

      const communities = await communitiesQuery;

      // Get impact stories
      const impactStories = await getImpactStories(user, councilFilter, db);

      return {
        beneficiaries_reached: parseInt(beneficiariesStats.beneficiaries_reached) || 0,
        funds_distributed: parseFloat(fundsStats.funds_distributed) || 0,
        volunteer_hours: parseFloat(hoursStats.volunteer_hours) || 0,
        projects_completed: parseInt(completedProjectsStats.projects_completed) || 0,
        communities_served: communities.length,
        impact_stories: impactStories
      };
    }
  }
};

// Helper functions
const getEmptyDashboardStats = () => ({
  total_donations: 0,
  total_projects: 0,
  active_volunteers: 0,
  upcoming_events: 0,
  recent_activities: [],
  donation_trends: [],
  project_categories: []
});

const getRecentActivities = async (user, councilFilter, db) => {
  // This would typically come from an activities/audit log table
  // For now, we'll create a simplified version using existing data
  
  const activities = [];

  // Recent donations
  let donationQuery = db('donations')
    .select('donations.*', 'users.full_name as user_name', 'projects.title as project_title')
    .leftJoin('users', 'donations.donor_id', 'users.id')
    .leftJoin('projects', 'donations.project_id', 'projects.id')
    .where('donations.status', 'successful')
    .orderBy('donations.payment_date', 'desc')
    .limit(5);

  if (councilFilter.council_id) {
    donationQuery = donationQuery.where('donations.council_id', councilFilter.council_id);
  }

  const recentDonations = await donationQuery;
  
  recentDonations.forEach(donation => {
    activities.push({
      id: `donation_${donation.id}`,
      type: 'donation',
      description: `${donation.is_anonymous ? 'Anonymous donor' : donation.user_name || donation.donor_name} donated ₦${donation.amount.toLocaleString()}${donation.project_title ? ` to ${donation.project_title}` : ''}`,
      user: donation.donor_id ? { id: donation.donor_id, full_name: donation.user_name } : null,
      timestamp: donation.payment_date,
      metadata: { amount: donation.amount, project_title: donation.project_title }
    });
  });

  // Recent project creations
  let projectQuery = db('projects')
    .select('projects.*', 'users.full_name as creator_name')
    .join('users', 'projects.created_by', 'users.id')
    .orderBy('projects.created_at', 'desc')
    .limit(3);

  if (councilFilter.council_id) {
    projectQuery = projectQuery.where('projects.council_id', councilFilter.council_id);
  }

  const recentProjects = await projectQuery;
  
  recentProjects.forEach(project => {
    activities.push({
      id: `project_${project.id}`,
      type: 'project_created',
      description: `${project.creator_name} created project "${project.title}"`,
      user: { id: project.created_by, full_name: project.creator_name },
      timestamp: project.created_at,
      metadata: { project_title: project.title, category: project.category }
    });
  });

  // Sort by timestamp and return top 10
  return activities
    .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))
    .slice(0, 10);
};

const getDonationTrends = async (user, councilFilter, db) => {
  let query = db('donations')
    .select(
      db.raw("TO_CHAR(payment_date, 'YYYY-MM-DD') as date"),
      db.raw('SUM(amount) as amount'),
      db.raw('COUNT(*) as count')
    )
    .where('status', 'successful')
    .whereNotNull('payment_date')
    .where('payment_date', '>=', db.raw("CURRENT_DATE - INTERVAL '30 days'"))
    .groupBy(db.raw("TO_CHAR(payment_date, 'YYYY-MM-DD')"))
    .orderBy('date', 'asc');

  if (councilFilter.council_id) {
    query = query.where('council_id', councilFilter.council_id);
  }

  const trends = await query;
  
  return trends.map(trend => ({
    date: trend.date,
    amount: parseFloat(trend.amount),
    count: parseInt(trend.count)
  }));
};

const getProjectCategoriesStats = async (user, councilFilter, db) => {
  let query = db('projects')
    .select(
      'category',
      db.raw('COUNT(*) as count'),
      db.raw('SUM(raised_amount) as total_amount')
    )
    .groupBy('category')
    .orderBy('count', 'desc');

  if (councilFilter.council_id) {
    query = query.where('council_id', councilFilter.council_id);
  }

  const categories = await query;
  const totalProjects = categories.reduce((sum, cat) => sum + parseInt(cat.count), 0);
  
  return categories.map(category => ({
    category: category.category.toUpperCase(),
    count: parseInt(category.count),
    total_amount: parseFloat(category.total_amount) || 0,
    percentage: totalProjects > 0 ? (parseInt(category.count) / totalProjects) * 100 : 0
  }));
};

const getImpactStories = async (user, councilFilter, db) => {
  // This would typically come from a dedicated impact stories table
  // For now, we'll use completed projects with impact reports
  
  let query = db('projects')
    .select('id', 'title', 'impact_report', 'created_at')
    .where('status', 'completed')
    .whereNotNull('impact_report')
    .orderBy('created_at', 'desc')
    .limit(5);

  if (councilFilter.council_id) {
    query = query.where('council_id', councilFilter.council_id);
  }

  const stories = await query;
  
  return stories.map(story => ({
    id: story.id,
    title: story.title,
    description: story.impact_report,
    image_url: null, // Would be populated from project images
    project: story,
    created_at: story.created_at
  }));
};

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

const getUserAccessibleCouncils = async (user, db) => {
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

module.exports = analyticsResolvers;
const { AuthenticationError, ForbiddenError } = require('apollo-server-express');
const { createAuditLog } = require('../../middleware/audit');

const projectResolvers = {
  Query: {
    projects: async (parent, { filters = {}, pagination = {} }, { db }) => {
      const { first = 20, after } = pagination;
      const offset = after ? parseInt(Buffer.from(after, 'base64').toString()) : 0;

      let query = db('projects')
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

      if (filters.council_id) {
        query = query.where('council_id', filters.council_id);
      }

      if (filters.is_featured !== undefined) {
        query = query.where('is_featured', filters.is_featured);
      }

      if (filters.search) {
        query = query.where(function() {
          this.where('title', 'ilike', `%${filters.search}%`)
              .orWhere('description', 'ilike', `%${filters.search}%`);
        });
      }

      const projects = await query;

      // Get total count
      let countQuery = db('projects').count('* as total');
      if (filters.category) countQuery = countQuery.where('category', filters.category.toLowerCase());
      if (filters.status) countQuery = countQuery.where('status', filters.status.toLowerCase());
      if (filters.council_id) countQuery = countQuery.where('council_id', filters.council_id);
      if (filters.is_featured !== undefined) countQuery = countQuery.where('is_featured', filters.is_featured);
      if (filters.search) {
        countQuery = countQuery.where(function() {
          this.where('title', 'ilike', `%${filters.search}%`)
              .orWhere('description', 'ilike', `%${filters.search}%`);
        });
      }

      const [{ total }] = await countQuery;

      return {
        edges: projects.map((project, index) => ({
          node: project,
          cursor: Buffer.from((offset + index + 1).toString()).toString('base64')
        })),
        pageInfo: {
          hasNextPage: projects.length === first,
          hasPreviousPage: offset > 0,
          startCursor: projects.length > 0 ? Buffer.from((offset + 1).toString()).toString('base64') : null,
          endCursor: projects.length > 0 ? Buffer.from((offset + projects.length).toString()).toString('base64') : null
        },
        totalCount: parseInt(total)
      };
    },

    project: async (parent, { id }, { db }) => {
      return await db('projects').where({ id }).first();
    },

    featuredProjects: async (parent, { limit }, { db }) => {
      return await db('projects')
        .where({ is_featured: true, status: 'active' })
        .orderBy('created_at', 'desc')
        .limit(limit);
    }
  },

  Mutation: {
    createProject: async (parent, { input }, { user, db }) => {
      if (!user) {
        throw new AuthenticationError('Authentication required');
      }

      // Check permissions
      if (!['lagos_central_admin', 'particular_council_admin', 'conference_president', 'conference_treasurer'].includes(user.role)) {
        throw new ForbiddenError('Insufficient permissions to create projects');
      }

      // Validate council access
      const hasAccess = await checkCouncilAccess(user, input.council_id, db);
      if (!hasAccess) {
        throw new ForbiddenError('Access denied to this council');
      }

      const [project] = await db('projects').insert({
        title: input.title,
        description: input.description,
        category: input.category.toLowerCase(),
        council_id: input.council_id,
        created_by: user.id,
        target_amount: input.target_amount,
        raised_amount: 0,
        status: 'draft',
        start_date: input.start_date,
        end_date: input.end_date,
        beneficiaries_count: input.beneficiaries_count || 0,
        is_featured: input.is_featured || false,
        allow_anonymous_donations: input.allow_anonymous_donations !== false
      }).returning('*');

      // Create audit log
      await createAuditLog(
        user.id,
        'project_created',
        'project',
        project.id,
        null,
        { title: input.title, category: input.category }
      );

      return project;
    },

    updateProject: async (parent, { id, input }, { user, db }) => {
      if (!user) {
        throw new AuthenticationError('Authentication required');
      }

      const project = await db('projects').where({ id }).first();
      if (!project) {
        throw new Error('Project not found');
      }

      // Check permissions
      const hasAccess = await checkCouncilAccess(user, project.council_id, db);
      if (!hasAccess) {
        throw new ForbiddenError('Access denied to this project');
      }

      const updateData = {};
      if (input.title) updateData.title = input.title;
      if (input.description) updateData.description = input.description;
      if (input.category) updateData.category = input.category.toLowerCase();
      if (input.target_amount) updateData.target_amount = input.target_amount;
      if (input.start_date !== undefined) updateData.start_date = input.start_date;
      if (input.end_date !== undefined) updateData.end_date = input.end_date;
      if (input.beneficiaries_count !== undefined) updateData.beneficiaries_count = input.beneficiaries_count;
      if (input.is_featured !== undefined) updateData.is_featured = input.is_featured;
      if (input.allow_anonymous_donations !== undefined) updateData.allow_anonymous_donations = input.allow_anonymous_donations;
      if (input.status) updateData.status = input.status.toLowerCase();
      if (input.impact_report) updateData.impact_report = input.impact_report;

      const [updatedProject] = await db('projects')
        .where({ id })
        .update(updateData)
        .returning('*');

      // Create audit log
      await createAuditLog(
        user.id,
        'project_updated',
        'project',
        id,
        project,
        updateData
      );

      return updatedProject;
    },

    deleteProject: async (parent, { id }, { user, db }) => {
      if (!user) {
        throw new AuthenticationError('Authentication required');
      }

      const project = await db('projects').where({ id }).first();
      if (!project) {
        throw new Error('Project not found');
      }

      // Check permissions
      const hasAccess = await checkCouncilAccess(user, project.council_id, db);
      if (!hasAccess) {
        throw new ForbiddenError('Access denied to this project');
      }

      // Check if project has donations
      const donationCount = await db('donations')
        .count('* as count')
        .where({ project_id: id, status: 'successful' })
        .first();

      if (parseInt(donationCount.count) > 0) {
        throw new Error('Cannot delete project with existing donations');
      }

      await db('projects').where({ id }).del();

      // Create audit log
      await createAuditLog(
        user.id,
        'project_deleted',
        'project',
        id,
        project,
        null
      );

      return true;
    }
  },

  Project: {
    council: async (project, args, { db }) => {
      return await db('councils').where({ id: project.council_id }).first();
    },

    created_by: async (project, args, { db }) => {
      return await db('users').where({ id: project.created_by }).first();
    },

    images: (project) => {
      return JSON.parse(project.images || '[]');
    },

    documents: (project) => {
      return JSON.parse(project.documents || '[]');
    },

    donations: async (project, args, { db }) => {
      return await db('donations')
        .where({ project_id: project.id })
        .orderBy('created_at', 'desc');
    },

    progress_percentage: (project) => {
      if (project.target_amount === 0) return 0;
      return Math.min((project.raised_amount / project.target_amount) * 100, 100);
    },

    days_remaining: (project) => {
      if (!project.end_date) return null;
      
      const endDate = new Date(project.end_date);
      const today = new Date();
      const diffTime = endDate - today;
      const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
      
      return diffDays > 0 ? diffDays : 0;
    },

    category: (project) => {
      return project.category.toUpperCase();
    },

    status: (project) => {
      return project.status.toUpperCase();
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

module.exports = projectResolvers;
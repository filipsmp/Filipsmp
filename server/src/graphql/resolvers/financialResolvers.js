const { AuthenticationError, ForbiddenError } = require('apollo-server-express');

const financialResolvers = {
  Query: {
    financialDocuments: async (parent, { filters = {}, pagination = {} }, { user, db }) => {
      if (!user) {
        throw new AuthenticationError('Authentication required');
      }

      const { first = 20, after } = pagination;
      const offset = after ? parseInt(Buffer.from(after, 'base64').toString()) : 0;

      let query = db('financial_documents')
        .select(
          'financial_documents.*',
          'councils.name as council_name',
          'users.full_name as uploaded_by_name',
          'projects.title as project_title'
        )
        .join('councils', 'financial_documents.council_id', 'councils.id')
        .join('users', 'financial_documents.uploaded_by', 'users.id')
        .leftJoin('projects', 'financial_documents.project_id', 'projects.id')
        .orderBy('financial_documents.created_at', 'desc')
        .limit(first)
        .offset(offset);

      // Apply filters
      if (filters.council_id) {
        // Check access to council
        const hasAccess = await checkCouncilAccess(user, filters.council_id, db);
        if (!hasAccess) {
          throw new ForbiddenError('Access denied to this council');
        }
        query = query.where('financial_documents.council_id', filters.council_id);
      } else {
        // Filter by user's accessible councils
        const accessibleCouncils = await getUserAccessibleCouncils(user, db);
        query = query.whereIn('financial_documents.council_id', accessibleCouncils);
      }

      if (filters.document_type) {
        query = query.where('financial_documents.document_type', filters.document_type.toLowerCase());
      }

      if (filters.status) {
        query = query.where('financial_documents.status', filters.status.toLowerCase());
      }

      if (filters.uploaded_by) {
        query = query.where('financial_documents.uploaded_by', filters.uploaded_by);
      }

      if (filters.date_from) {
        query = query.where('financial_documents.document_date', '>=', filters.date_from);
      }

      if (filters.date_to) {
        query = query.where('financial_documents.document_date', '<=', filters.date_to);
      }

      const documents = await query;

      // Get total count
      let countQuery = db('financial_documents').count('* as total');
      if (filters.council_id) {
        countQuery = countQuery.where('council_id', filters.council_id);
      } else {
        const accessibleCouncils = await getUserAccessibleCouncils(user, db);
        countQuery = countQuery.whereIn('council_id', accessibleCouncils);
      }
      if (filters.document_type) countQuery = countQuery.where('document_type', filters.document_type.toLowerCase());
      if (filters.status) countQuery = countQuery.where('status', filters.status.toLowerCase());
      if (filters.uploaded_by) countQuery = countQuery.where('uploaded_by', filters.uploaded_by);
      if (filters.date_from) countQuery = countQuery.where('document_date', '>=', filters.date_from);
      if (filters.date_to) countQuery = countQuery.where('document_date', '<=', filters.date_to);

      const [{ total }] = await countQuery;

      return {
        edges: documents.map((document, index) => ({
          node: document,
          cursor: Buffer.from((offset + index + 1).toString()).toString('base64')
        })),
        pageInfo: {
          hasNextPage: documents.length === first,
          hasPreviousPage: offset > 0,
          startCursor: documents.length > 0 ? Buffer.from((offset + 1).toString()).toString('base64') : null,
          endCursor: documents.length > 0 ? Buffer.from((offset + documents.length).toString()).toString('base64') : null
        },
        totalCount: parseInt(total)
      };
    }
  },

  FinancialDocument: {
    council: async (document, args, { db }) => {
      return await db('councils').where({ id: document.council_id }).first();
    },

    uploaded_by: async (document, args, { db }) => {
      return await db('users')
        .select('id', 'full_name', 'role')
        .where({ id: document.uploaded_by })
        .first();
    },

    approved_by: async (document, args, { db }) => {
      if (!document.approved_by) return null;
      
      return await db('users')
        .select('id', 'full_name', 'role')
        .where({ id: document.approved_by })
        .first();
    },

    project: async (document, args, { db }) => {
      if (!document.project_id) return null;
      
      return await db('projects').where({ id: document.project_id }).first();
    },

    donation: async (document, args, { db }) => {
      if (!document.donation_id) return null;
      
      return await db('donations').where({ id: document.donation_id }).first();
    },

    metadata: (document) => {
      return JSON.parse(document.metadata || '{}');
    },

    document_type: (document) => {
      return document.document_type.toUpperCase();
    },

    status: (document) => {
      return document.status.toUpperCase();
    }
  }
};

// Helper functions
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

const getUserAccessibleCouncils = async (user, db) => {
  if (user.role === 'lagos_central_admin') {
    // Get all councils
    const councils = await db('councils').select('id').where('is_active', true);
    return councils.map(c => c.id);
  }

  if (user.role === 'particular_council_admin') {
    // Get own council and all child conferences
    const councils = await db('councils')
      .select('id')
      .where('is_active', true)
      .andWhere(function() {
        this.where('id', user.council_id)
            .orWhere('parent_id', user.council_id);
      });
    return councils.map(c => c.id);
  }

  // Regular users can only access their own council
  return [user.council_id].filter(Boolean);
};

module.exports = financialResolvers;
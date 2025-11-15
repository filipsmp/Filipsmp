const jwt = require('jsonwebtoken');
const db = require('../config/database');
const logger = require('../config/logger');

const authMiddleware = async (req, res, next) => {
  try {
    const token = req.header('Authorization')?.replace('Bearer ', '');
    
    if (!token) {
      req.user = null;
      return next();
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const user = await db('users')
      .select('id', 'full_name', 'email', 'role', 'council_id', 'is_active', 'is_verified')
      .where({ id: decoded.userId, is_active: true })
      .first();

    if (!user) {
      return res.status(401).json({ error: 'Invalid token' });
    }

    // Update last login
    await db('users')
      .where({ id: user.id })
      .update({ 
        last_login_at: new Date(),
        last_login_ip: req.ip
      });

    req.user = user;
    next();
  } catch (error) {
    logger.error('Auth middleware error', { error: error.message });
    return res.status(401).json({ error: 'Invalid token' });
  }
};

const requireAuth = (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  next();
};

const requireRole = (roles) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Insufficient permissions' });
    }

    next();
  };
};

const requireCouncilAccess = (councilIdParam = 'councilId') => {
  return async (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const councilId = req.params[councilIdParam] || req.body[councilIdParam];
    
    // Lagos Central Admin has access to everything
    if (req.user.role === 'lagos_central_admin') {
      return next();
    }

    // Check if user has access to this council
    const hasAccess = await checkCouncilAccess(req.user, councilId);
    
    if (!hasAccess) {
      return res.status(403).json({ error: 'Access denied to this council' });
    }

    next();
  };
};

const checkCouncilAccess = async (user, councilId) => {
  try {
    // If user is directly associated with the council
    if (user.council_id === councilId) {
      return true;
    }

    // Get the council hierarchy
    const council = await db('councils').where({ id: councilId }).first();
    if (!council) return false;

    // Check if user has access through hierarchy
    if (user.role === 'particular_council_admin') {
      // Can access their own particular council and all conferences under it
      if (user.council_id === council.id || user.council_id === council.parent_id) {
        return true;
      }
    }

    return false;
  } catch (error) {
    logger.error('Error checking council access', { error: error.message, user: user.id, councilId });
    return false;
  }
};

module.exports = {
  authMiddleware,
  requireAuth,
  requireRole,
  requireCouncilAccess,
  checkCouncilAccess
};
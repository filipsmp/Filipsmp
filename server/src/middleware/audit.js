const db = require('../config/database');
const logger = require('../config/logger');

const auditMiddleware = async (req, res, next) => {
  // Skip audit logging for health checks and static files
  if (req.path === '/health' || req.path.startsWith('/uploads')) {
    return next();
  }

  const originalSend = res.send;
  const startTime = Date.now();

  res.send = function(data) {
    const duration = Date.now() - startTime;
    
    // Log the request
    logRequest(req, res, duration, data);
    
    originalSend.call(this, data);
  };

  next();
};

const logRequest = async (req, res, duration, responseData) => {
  try {
    const auditData = {
      method: req.method,
      url: req.url,
      status_code: res.statusCode,
      duration,
      ip_address: req.ip,
      user_agent: req.get('User-Agent'),
      user_id: req.user?.id || null,
      request_body: sanitizeRequestBody(req.body),
      response_size: Buffer.byteLength(responseData || '', 'utf8'),
      timestamp: new Date()
    };

    // Log to Winston
    logger.info('HTTP Request', auditData);

    // Store critical actions in database
    if (shouldStoreInDatabase(req, res)) {
      await storeAuditLog(req, res, auditData);
    }
  } catch (error) {
    logger.error('Audit logging error', { error: error.message });
  }
};

const sanitizeRequestBody = (body) => {
  if (!body || typeof body !== 'object') return body;
  
  const sanitized = { ...body };
  const sensitiveFields = ['password', 'password_hash', 'token', 'secret', 'key'];
  
  sensitiveFields.forEach(field => {
    if (sanitized[field]) {
      sanitized[field] = '[REDACTED]';
    }
  });
  
  return sanitized;
};

const shouldStoreInDatabase = (req, res) => {
  // Store in database for:
  // - Authentication actions
  // - Financial operations
  // - Administrative actions
  // - Failed requests (4xx, 5xx)
  
  const criticalPaths = ['/api/auth', '/api/payments', '/graphql'];
  const isCriticalPath = criticalPaths.some(path => req.url.startsWith(path));
  const isError = res.statusCode >= 400;
  const isAdminAction = req.user?.role?.includes('admin');
  
  return isCriticalPath || isError || isAdminAction;
};

const storeAuditLog = async (req, res, auditData) => {
  try {
    await db('audit_logs').insert({
      user_id: req.user?.id || null,
      action: `${req.method} ${req.url}`,
      resource_type: 'http_request',
      resource_id: null,
      old_values: null,
      new_values: {
        request_body: auditData.request_body,
        status_code: auditData.status_code,
        duration: auditData.duration
      },
      ip_address: auditData.ip_address,
      user_agent: auditData.user_agent,
      metadata: {
        url: auditData.url,
        method: auditData.method,
        response_size: auditData.response_size
      },
      severity: getSeverityLevel(req, res)
    });
  } catch (error) {
    logger.error('Failed to store audit log in database', { error: error.message });
  }
};

const getSeverityLevel = (req, res) => {
  if (res.statusCode >= 500) return 'critical';
  if (res.statusCode >= 400) return 'high';
  if (req.url.includes('/api/payments') || req.url.includes('/api/auth')) return 'medium';
  return 'low';
};

const createAuditLog = async (userId, action, resourceType, resourceId, oldValues, newValues, metadata = {}) => {
  try {
    await db('audit_logs').insert({
      user_id: userId,
      action,
      resource_type: resourceType,
      resource_id: resourceId,
      old_values: oldValues,
      new_values: newValues,
      metadata,
      severity: 'medium'
    });
  } catch (error) {
    logger.error('Failed to create audit log', { error: error.message });
  }
};

module.exports = {
  auditMiddleware,
  createAuditLog
};
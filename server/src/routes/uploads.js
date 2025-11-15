const express = require('express');
const multer = require('multer');
const sharp = require('sharp');
const path = require('path');
const fs = require('fs').promises;
const { v4: uuidv4 } = require('uuid');

const db = require('../config/database');
const logger = require('../config/logger');
const { authMiddleware, requireAuth, requireRole } = require('../middleware/auth');
const { createAuditLog } = require('../middleware/audit');

const router = express.Router();

// Apply auth middleware to all routes
router.use(authMiddleware);

// Configure multer for file uploads
const storage = multer.diskStorage({
  destination: async (req, file, cb) => {
    const uploadDir = path.join(__dirname, '../../uploads', req.body.upload_type || 'general');
    
    try {
      await fs.mkdir(uploadDir, { recursive: true });
      cb(null, uploadDir);
    } catch (error) {
      cb(error);
    }
  },
  filename: (req, file, cb) => {
    const uniqueName = `${uuidv4()}_${Date.now()}${path.extname(file.originalname)}`;
    cb(null, uniqueName);
  }
});

const fileFilter = (req, file, cb) => {
  const allowedTypes = process.env.ALLOWED_FILE_TYPES?.split(',') || [
    'jpg', 'jpeg', 'png', 'gif', 'pdf', 'doc', 'docx', 'xls', 'xlsx'
  ];
  
  const fileExtension = path.extname(file.originalname).toLowerCase().substring(1);
  
  if (allowedTypes.includes(fileExtension)) {
    cb(null, true);
  } else {
    cb(new Error(`File type .${fileExtension} is not allowed`), false);
  }
};

const upload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: parseInt(process.env.MAX_FILE_SIZE) || 10 * 1024 * 1024, // 10MB default
    files: 5 // Maximum 5 files per request
  }
});

// Upload financial documents
router.post('/financial-documents', requireAuth, upload.array('documents', 5), async (req, res) => {
  try {
    if (!req.files || req.files.length === 0) {
      return res.status(400).json({ error: 'No files uploaded' });
    }

    const {
      council_id,
      document_type,
      title,
      description,
      amount,
      currency = 'NGN',
      document_date,
      project_id,
      donation_id
    } = req.body;

    // Validate required fields
    if (!council_id || !document_type || !title) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    // Validate council access
    const council = await db('councils').where({ id: council_id, is_active: true }).first();
    if (!council) {
      return res.status(400).json({ error: 'Invalid council ID' });
    }

    // Check user permissions
    const hasAccess = await checkCouncilAccess(req.user, council_id);
    if (!hasAccess) {
      return res.status(403).json({ error: 'Access denied to this council' });
    }

    const uploadedDocuments = [];

    for (const file of req.files) {
      // Process image files
      if (file.mimetype.startsWith('image/')) {
        await processImage(file.path);
      }

      // Save document record
      const [document] = await db('financial_documents').insert({
        council_id,
        uploaded_by: req.user.id,
        document_type,
        title,
        description,
        file_path: file.path,
        file_name: file.originalname,
        file_type: file.mimetype,
        file_size: file.size,
        amount: amount ? parseFloat(amount) : null,
        currency,
        document_date: document_date ? new Date(document_date) : null,
        project_id: project_id || null,
        donation_id: donation_id || null,
        status: 'pending'
      }).returning('*');

      uploadedDocuments.push(document);

      // Create audit log
      await createAuditLog(
        req.user.id,
        'document_uploaded',
        'financial_document',
        document.id,
        null,
        { document_type, title, file_name: file.originalname }
      );
    }

    logger.info('Financial documents uploaded', {
      userId: req.user.id,
      councilId: council_id,
      documentCount: uploadedDocuments.length
    });

    res.json({
      message: 'Documents uploaded successfully',
      documents: uploadedDocuments
    });
  } catch (error) {
    logger.error('Financial document upload error', { error: error.message });
    res.status(500).json({ error: 'Failed to upload documents' });
  }
});

// Upload project images
router.post('/project-images', requireAuth, upload.array('images', 10), async (req, res) => {
  try {
    if (!req.files || req.files.length === 0) {
      return res.status(400).json({ error: 'No images uploaded' });
    }

    const { project_id } = req.body;

    if (!project_id) {
      return res.status(400).json({ error: 'Project ID is required' });
    }

    // Validate project exists and user has access
    const project = await db('projects')
      .join('councils', 'projects.council_id', 'councils.id')
      .select('projects.*', 'councils.name as council_name')
      .where('projects.id', project_id)
      .first();

    if (!project) {
      return res.status(404).json({ error: 'Project not found' });
    }

    const hasAccess = await checkCouncilAccess(req.user, project.council_id);
    if (!hasAccess) {
      return res.status(403).json({ error: 'Access denied to this project' });
    }

    const processedImages = [];

    for (const file of req.files) {
      // Process and optimize image
      const optimizedPath = await processImage(file.path);
      
      processedImages.push({
        original_name: file.originalname,
        file_path: optimizedPath,
        file_size: file.size,
        mime_type: file.mimetype
      });
    }

    // Update project with new images
    const currentImages = JSON.parse(project.images || '[]');
    const updatedImages = [...currentImages, ...processedImages];

    await db('projects')
      .where({ id: project_id })
      .update({ images: JSON.stringify(updatedImages) });

    // Create audit log
    await createAuditLog(
      req.user.id,
      'project_images_uploaded',
      'project',
      project_id,
      { image_count: currentImages.length },
      { image_count: updatedImages.length }
    );

    logger.info('Project images uploaded', {
      userId: req.user.id,
      projectId: project_id,
      imageCount: processedImages.length
    });

    res.json({
      message: 'Images uploaded successfully',
      images: processedImages
    });
  } catch (error) {
    logger.error('Project image upload error', { error: error.message });
    res.status(500).json({ error: 'Failed to upload images' });
  }
});

// Upload user profile picture
router.post('/profile-picture', requireAuth, upload.single('profile_picture'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No image uploaded' });
    }

    // Validate image type
    if (!req.file.mimetype.startsWith('image/')) {
      return res.status(400).json({ error: 'Only image files are allowed' });
    }

    // Process and optimize image
    const optimizedPath = await processProfileImage(req.file.path);

    // Update user profile
    await db('users')
      .where({ id: req.user.id })
      .update({
        profile_data: db.raw(`
          COALESCE(profile_data, '{}')::jsonb || 
          '{"profile_picture": "${optimizedPath}"}'::jsonb
        `)
      });

    // Create audit log
    await createAuditLog(
      req.user.id,
      'profile_picture_updated',
      'user',
      req.user.id,
      null,
      { profile_picture: optimizedPath }
    );

    logger.info('Profile picture uploaded', {
      userId: req.user.id,
      filePath: optimizedPath
    });

    res.json({
      message: 'Profile picture uploaded successfully',
      profile_picture_url: `/uploads/profiles/${path.basename(optimizedPath)}`
    });
  } catch (error) {
    logger.error('Profile picture upload error', { error: error.message });
    res.status(500).json({ error: 'Failed to upload profile picture' });
  }
});

// Get financial documents
router.get('/financial-documents', requireAuth, async (req, res) => {
  try {
    const { council_id, document_type, status, page = 1, limit = 20 } = req.query;
    const offset = (page - 1) * limit;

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
      .limit(limit)
      .offset(offset);

    // Apply filters
    if (council_id) {
      // Check access to council
      const hasAccess = await checkCouncilAccess(req.user, council_id);
      if (!hasAccess) {
        return res.status(403).json({ error: 'Access denied to this council' });
      }
      query = query.where('financial_documents.council_id', council_id);
    } else {
      // Filter by user's accessible councils
      const accessibleCouncils = await getUserAccessibleCouncils(req.user);
      query = query.whereIn('financial_documents.council_id', accessibleCouncils);
    }

    if (document_type) {
      query = query.where('financial_documents.document_type', document_type);
    }

    if (status) {
      query = query.where('financial_documents.status', status);
    }

    const documents = await query;

    // Get total count
    let countQuery = db('financial_documents').count('* as total');
    if (council_id) {
      countQuery = countQuery.where('council_id', council_id);
    } else {
      const accessibleCouncils = await getUserAccessibleCouncils(req.user);
      countQuery = countQuery.whereIn('council_id', accessibleCouncils);
    }
    if (document_type) countQuery = countQuery.where('document_type', document_type);
    if (status) countQuery = countQuery.where('status', status);

    const [{ total }] = await countQuery;

    res.json({
      documents,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total: parseInt(total),
        pages: Math.ceil(total / limit)
      }
    });
  } catch (error) {
    logger.error('Get financial documents error', { error: error.message });
    res.status(500).json({ error: 'Failed to get documents' });
  }
});

// Approve/reject financial document
router.patch('/financial-documents/:id/status', requireAuth, requireRole(['lagos_central_admin', 'particular_council_admin', 'conference_treasurer']), async (req, res) => {
  try {
    const { id } = req.params;
    const { status, notes } = req.body;

    if (!['approved', 'rejected'].includes(status)) {
      return res.status(400).json({ error: 'Invalid status' });
    }

    const document = await db('financial_documents').where({ id }).first();
    if (!document) {
      return res.status(404).json({ error: 'Document not found' });
    }

    // Check access
    const hasAccess = await checkCouncilAccess(req.user, document.council_id);
    if (!hasAccess) {
      return res.status(403).json({ error: 'Access denied' });
    }

    // Update document status
    await db('financial_documents')
      .where({ id })
      .update({
        status,
        approved_by: req.user.id,
        approved_at: new Date(),
        approval_notes: notes
      });

    // Create audit log
    await createAuditLog(
      req.user.id,
      `document_${status}`,
      'financial_document',
      id,
      { status: document.status },
      { status, notes }
    );

    logger.info('Document status updated', {
      documentId: id,
      status,
      approvedBy: req.user.id
    });

    res.json({ message: `Document ${status} successfully` });
  } catch (error) {
    logger.error('Update document status error', { error: error.message });
    res.status(500).json({ error: 'Failed to update document status' });
  }
});

// Helper functions

const processImage = async (imagePath) => {
  try {
    const outputPath = imagePath.replace(/\.[^/.]+$/, '_optimized.jpg');
    
    await sharp(imagePath)
      .resize(1200, 800, { 
        fit: 'inside',
        withoutEnlargement: true 
      })
      .jpeg({ 
        quality: 85,
        progressive: true 
      })
      .toFile(outputPath);

    // Remove original file
    await fs.unlink(imagePath);
    
    return outputPath;
  } catch (error) {
    logger.error('Image processing error', { error: error.message });
    return imagePath; // Return original path if processing fails
  }
};

const processProfileImage = async (imagePath) => {
  try {
    const profileDir = path.join(__dirname, '../../uploads/profiles');
    await fs.mkdir(profileDir, { recursive: true });
    
    const outputPath = path.join(profileDir, `${uuidv4()}_profile.jpg`);
    
    await sharp(imagePath)
      .resize(300, 300, { 
        fit: 'cover',
        position: 'center'
      })
      .jpeg({ 
        quality: 90,
        progressive: true 
      })
      .toFile(outputPath);

    // Remove original file
    await fs.unlink(imagePath);
    
    return outputPath;
  } catch (error) {
    logger.error('Profile image processing error', { error: error.message });
    return imagePath;
  }
};

const checkCouncilAccess = async (user, councilId) => {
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

const getUserAccessibleCouncils = async (user) => {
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

module.exports = router;
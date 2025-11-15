const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const speakeasy = require('speakeasy');
const QRCode = require('qrcode');
const { v4: uuidv4 } = require('uuid');
const Joi = require('joi');

const db = require('../config/database');
const logger = require('../config/logger');
const { authMiddleware, requireAuth } = require('../middleware/auth');
const { createAuditLog } = require('../middleware/audit');
const { sendEmail } = require('../services/emailService');

const router = express.Router();

// Apply auth middleware to all routes
router.use(authMiddleware);

// Validation schemas
const registerSchema = Joi.object({
  full_name: Joi.string().min(2).max(100).required(),
  email: Joi.string().email().required(),
  phone: Joi.string().pattern(/^\+?[1-9]\d{1,14}$/).optional(),
  password: Joi.string().min(8).required(),
  role: Joi.string().valid(
    'conference_president',
    'conference_treasurer', 
    'conference_secretary',
    'conference_member',
    'volunteer',
    'donor'
  ).required(),
  council_id: Joi.string().uuid().optional()
});

const loginSchema = Joi.object({
  email: Joi.string().email().required(),
  password: Joi.string().required(),
  two_factor_code: Joi.string().length(6).optional()
});

// Register new user
router.post('/register', async (req, res) => {
  try {
    const { error, value } = registerSchema.validate(req.body);
    if (error) {
      return res.status(400).json({ error: error.details[0].message });
    }

    const { full_name, email, phone, password, role, council_id } = value;

    // Check if user already exists
    const existingUser = await db('users').where({ email }).first();
    if (existingUser) {
      return res.status(400).json({ error: 'User already exists with this email' });
    }

    // Validate council_id if provided
    if (council_id) {
      const council = await db('councils').where({ id: council_id, is_active: true }).first();
      if (!council) {
        return res.status(400).json({ error: 'Invalid council ID' });
      }
    }

    // Hash password
    const password_hash = await bcrypt.hash(password, parseInt(process.env.BCRYPT_ROUNDS) || 12);

    // Generate verification token
    const verification_token = uuidv4();

    // Create user
    const [user] = await db('users').insert({
      full_name,
      email,
      phone,
      password_hash,
      role,
      council_id,
      verification_token,
      is_verified: false,
      is_active: true
    }).returning(['id', 'full_name', 'email', 'role', 'council_id', 'is_verified']);

    // Send verification email
    await sendEmail({
      to: email,
      subject: 'Welcome to SSVP LagosConnect - Verify Your Account',
      template: 'verification',
      data: {
        name: full_name,
        verification_link: `${process.env.FRONTEND_URL}/verify-email?token=${verification_token}`
      }
    });

    // Create audit log
    await createAuditLog(
      user.id,
      'user_registered',
      'user',
      user.id,
      null,
      { email, role, council_id }
    );

    logger.info('User registered successfully', { userId: user.id, email, role });

    res.status(201).json({
      message: 'User registered successfully. Please check your email to verify your account.',
      user: {
        id: user.id,
        full_name: user.full_name,
        email: user.email,
        role: user.role,
        is_verified: user.is_verified
      }
    });
  } catch (error) {
    logger.error('Registration error', { error: error.message });
    res.status(500).json({ error: 'Registration failed' });
  }
});

// Login user
router.post('/login', async (req, res) => {
  try {
    const { error, value } = loginSchema.validate(req.body);
    if (error) {
      return res.status(400).json({ error: error.details[0].message });
    }

    const { email, password, two_factor_code } = value;

    // Find user
    const user = await db('users')
      .where({ email, is_active: true })
      .first();

    if (!user) {
      await createAuditLog(null, 'login_failed', 'user', null, null, { email, reason: 'user_not_found' });
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    // Verify password
    const isValidPassword = await bcrypt.compare(password, user.password_hash);
    if (!isValidPassword) {
      await createAuditLog(user.id, 'login_failed', 'user', user.id, null, { reason: 'invalid_password' });
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    // Check if 2FA is enabled
    if (user.two_factor_enabled) {
      if (!two_factor_code) {
        return res.status(200).json({ 
          requires_2fa: true,
          message: 'Two-factor authentication code required'
        });
      }

      const verified = speakeasy.totp.verify({
        secret: user.two_factor_secret,
        encoding: 'base32',
        token: two_factor_code,
        window: 2
      });

      if (!verified) {
        await createAuditLog(user.id, 'login_failed', 'user', user.id, null, { reason: 'invalid_2fa' });
        return res.status(401).json({ error: 'Invalid two-factor authentication code' });
      }
    }

    // Generate JWT token
    const token = jwt.sign(
      { userId: user.id, email: user.email, role: user.role },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
    );

    // Update last login
    await db('users')
      .where({ id: user.id })
      .update({ 
        last_login_at: new Date(),
        last_login_ip: req.ip
      });

    // Create audit log
    await createAuditLog(user.id, 'login_successful', 'user', user.id, null, { ip: req.ip });

    logger.info('User logged in successfully', { userId: user.id, email });

    res.json({
      token,
      user: {
        id: user.id,
        full_name: user.full_name,
        email: user.email,
        role: user.role,
        council_id: user.council_id,
        is_verified: user.is_verified,
        two_factor_enabled: user.two_factor_enabled
      }
    });
  } catch (error) {
    logger.error('Login error', { error: error.message });
    res.status(500).json({ error: 'Login failed' });
  }
});

// Verify email
router.post('/verify-email', async (req, res) => {
  try {
    const { token } = req.body;

    if (!token) {
      return res.status(400).json({ error: 'Verification token is required' });
    }

    const user = await db('users')
      .where({ verification_token: token, is_active: true })
      .first();

    if (!user) {
      return res.status(400).json({ error: 'Invalid or expired verification token' });
    }

    // Update user as verified
    await db('users')
      .where({ id: user.id })
      .update({
        is_verified: true,
        email_verified_at: new Date(),
        verification_token: null
      });

    // Create audit log
    await createAuditLog(user.id, 'email_verified', 'user', user.id, null, null);

    logger.info('Email verified successfully', { userId: user.id, email: user.email });

    res.json({ message: 'Email verified successfully' });
  } catch (error) {
    logger.error('Email verification error', { error: error.message });
    res.status(500).json({ error: 'Email verification failed' });
  }
});

// Get current user profile
router.get('/profile', requireAuth, async (req, res) => {
  try {
    const user = await db('users')
      .select('id', 'full_name', 'email', 'phone', 'role', 'council_id', 'is_verified', 'two_factor_enabled', 'profile_data', 'created_at')
      .where({ id: req.user.id })
      .first();

    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    // Get council information if user belongs to one
    let council = null;
    if (user.council_id) {
      council = await db('councils')
        .select('id', 'name', 'type', 'state')
        .where({ id: user.council_id })
        .first();
    }

    res.json({
      user: {
        ...user,
        council
      }
    });
  } catch (error) {
    logger.error('Get profile error', { error: error.message, userId: req.user.id });
    res.status(500).json({ error: 'Failed to get user profile' });
  }
});

// Setup 2FA
router.post('/setup-2fa', requireAuth, async (req, res) => {
  try {
    const user = await db('users').where({ id: req.user.id }).first();
    
    if (user.two_factor_enabled) {
      return res.status(400).json({ error: 'Two-factor authentication is already enabled' });
    }

    const secret = speakeasy.generateSecret({
      name: `SSVP LagosConnect (${user.email})`,
      issuer: 'SSVP LagosConnect'
    });

    // Generate QR code
    const qrCodeUrl = await QRCode.toDataURL(secret.otpauth_url);

    // Store secret temporarily (not enabled yet)
    await db('users')
      .where({ id: user.id })
      .update({ two_factor_secret: secret.base32 });

    res.json({
      secret: secret.base32,
      qr_code: qrCodeUrl,
      manual_entry_key: secret.base32
    });
  } catch (error) {
    logger.error('Setup 2FA error', { error: error.message, userId: req.user.id });
    res.status(500).json({ error: 'Failed to setup two-factor authentication' });
  }
});

// Enable 2FA
router.post('/enable-2fa', requireAuth, async (req, res) => {
  try {
    const { code } = req.body;

    if (!code) {
      return res.status(400).json({ error: 'Verification code is required' });
    }

    const user = await db('users').where({ id: req.user.id }).first();

    if (!user.two_factor_secret) {
      return res.status(400).json({ error: 'Two-factor authentication setup not initiated' });
    }

    const verified = speakeasy.totp.verify({
      secret: user.two_factor_secret,
      encoding: 'base32',
      token: code,
      window: 2
    });

    if (!verified) {
      return res.status(400).json({ error: 'Invalid verification code' });
    }

    // Enable 2FA
    await db('users')
      .where({ id: user.id })
      .update({ two_factor_enabled: true });

    // Create audit log
    await createAuditLog(user.id, '2fa_enabled', 'user', user.id, null, null);

    logger.info('2FA enabled successfully', { userId: user.id });

    res.json({ message: 'Two-factor authentication enabled successfully' });
  } catch (error) {
    logger.error('Enable 2FA error', { error: error.message, userId: req.user.id });
    res.status(500).json({ error: 'Failed to enable two-factor authentication' });
  }
});

// Disable 2FA
router.post('/disable-2fa', requireAuth, async (req, res) => {
  try {
    const { password, code } = req.body;

    if (!password || !code) {
      return res.status(400).json({ error: 'Password and verification code are required' });
    }

    const user = await db('users').where({ id: req.user.id }).first();

    // Verify password
    const isValidPassword = await bcrypt.compare(password, user.password_hash);
    if (!isValidPassword) {
      return res.status(401).json({ error: 'Invalid password' });
    }

    // Verify 2FA code
    const verified = speakeasy.totp.verify({
      secret: user.two_factor_secret,
      encoding: 'base32',
      token: code,
      window: 2
    });

    if (!verified) {
      return res.status(400).json({ error: 'Invalid verification code' });
    }

    // Disable 2FA
    await db('users')
      .where({ id: user.id })
      .update({ 
        two_factor_enabled: false,
        two_factor_secret: null
      });

    // Create audit log
    await createAuditLog(user.id, '2fa_disabled', 'user', user.id, null, null);

    logger.info('2FA disabled successfully', { userId: user.id });

    res.json({ message: 'Two-factor authentication disabled successfully' });
  } catch (error) {
    logger.error('Disable 2FA error', { error: error.message, userId: req.user.id });
    res.status(500).json({ error: 'Failed to disable two-factor authentication' });
  }
});

module.exports = router;
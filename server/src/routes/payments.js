const express = require('express');
const axios = require('axios');
const crypto = require('crypto');
const { v4: uuidv4 } = require('uuid');
const Joi = require('joi');

const db = require('../config/database');
const logger = require('../config/logger');
const { authMiddleware } = require('../middleware/auth');
const { createAuditLog } = require('../middleware/audit');
const { sendEmail } = require('../services/emailService');

const router = express.Router();

// Apply auth middleware to all routes
router.use(authMiddleware);

// Validation schemas
const initiatePaymentSchema = Joi.object({
  amount: Joi.number().positive().required(),
  council_id: Joi.string().uuid().required(),
  project_id: Joi.string().uuid().optional(),
  payment_method: Joi.string().valid('paystack', 'flutterwave', 'opay').required(),
  donor_name: Joi.string().max(100).optional(),
  donor_email: Joi.string().email().optional(),
  donor_phone: Joi.string().pattern(/^\+?[1-9]\d{1,14}$/).optional(),
  message: Joi.string().max(500).optional(),
  is_anonymous: Joi.boolean().default(false),
  is_recurring: Joi.boolean().default(false),
  recurring_frequency: Joi.string().valid('weekly', 'monthly', 'quarterly', 'yearly').optional()
});

// Initiate payment
router.post('/initiate', async (req, res) => {
  try {
    const { error, value } = initiatePaymentSchema.validate(req.body);
    if (error) {
      return res.status(400).json({ error: error.details[0].message });
    }

    const {
      amount,
      council_id,
      project_id,
      payment_method,
      donor_name,
      donor_email,
      donor_phone,
      message,
      is_anonymous,
      is_recurring,
      recurring_frequency
    } = value;

    // Validate council exists
    const council = await db('councils').where({ id: council_id, is_active: true }).first();
    if (!council) {
      return res.status(400).json({ error: 'Invalid council ID' });
    }

    // Validate project if provided
    let project = null;
    if (project_id) {
      project = await db('projects').where({ id: project_id, status: 'active' }).first();
      if (!project) {
        return res.status(400).json({ error: 'Invalid or inactive project' });
      }
    }

    // Generate unique payment reference
    const payment_reference = `SSVP_${Date.now()}_${uuidv4().substring(0, 8)}`;

    // Create donation record
    const [donation] = await db('donations').insert({
      donor_id: req.user?.id || null,
      project_id,
      council_id,
      amount,
      payment_method,
      payment_reference,
      status: 'pending',
      is_anonymous,
      is_recurring,
      recurring_frequency,
      donor_name: is_anonymous ? null : (donor_name || req.user?.full_name),
      donor_email: is_anonymous ? null : (donor_email || req.user?.email),
      donor_phone: is_anonymous ? null : (donor_phone || req.user?.phone),
      message
    }).returning('*');

    // Initialize payment with selected gateway
    let paymentData;
    switch (payment_method) {
      case 'paystack':
        paymentData = await initiatePaystackPayment(donation);
        break;
      case 'flutterwave':
        paymentData = await initiateFlutterwavePayment(donation);
        break;
      case 'opay':
        paymentData = await initiateOpayPayment(donation);
        break;
      default:
        throw new Error('Unsupported payment method');
    }

    // Update donation with gateway reference
    await db('donations')
      .where({ id: donation.id })
      .update({ 
        gateway_reference: paymentData.reference,
        payment_metadata: JSON.stringify(paymentData.metadata || {})
      });

    // Create audit log
    await createAuditLog(
      req.user?.id || null,
      'payment_initiated',
      'donation',
      donation.id,
      null,
      { amount, payment_method, council_id, project_id }
    );

    logger.info('Payment initiated', { 
      donationId: donation.id,
      amount,
      payment_method,
      reference: payment_reference
    });

    res.json({
      donation_id: donation.id,
      payment_reference,
      gateway_reference: paymentData.reference,
      authorization_url: paymentData.authorization_url,
      access_code: paymentData.access_code
    });
  } catch (error) {
    logger.error('Payment initiation error', { error: error.message });
    res.status(500).json({ error: 'Failed to initiate payment' });
  }
});

// Paystack webhook
router.post('/webhook/paystack', async (req, res) => {
  try {
    const hash = crypto
      .createHmac('sha512', process.env.PAYSTACK_SECRET_KEY)
      .update(JSON.stringify(req.body))
      .digest('hex');

    if (hash !== req.headers['x-paystack-signature']) {
      return res.status(400).json({ error: 'Invalid signature' });
    }

    const { event, data } = req.body;

    if (event === 'charge.success') {
      await handleSuccessfulPayment(data.reference, 'paystack', data);
    }

    res.status(200).json({ status: 'success' });
  } catch (error) {
    logger.error('Paystack webhook error', { error: error.message });
    res.status(500).json({ error: 'Webhook processing failed' });
  }
});

// Flutterwave webhook
router.post('/webhook/flutterwave', async (req, res) => {
  try {
    const secretHash = process.env.FLUTTERWAVE_SECRET_HASH;
    const signature = req.headers['verif-hash'];

    if (!signature || signature !== secretHash) {
      return res.status(400).json({ error: 'Invalid signature' });
    }

    const { event, data } = req.body;

    if (event === 'charge.completed' && data.status === 'successful') {
      await handleSuccessfulPayment(data.tx_ref, 'flutterwave', data);
    }

    res.status(200).json({ status: 'success' });
  } catch (error) {
    logger.error('Flutterwave webhook error', { error: error.message });
    res.status(500).json({ error: 'Webhook processing failed' });
  }
});

// Verify payment manually
router.post('/verify/:reference', async (req, res) => {
  try {
    const { reference } = req.params;

    const donation = await db('donations')
      .where({ payment_reference: reference })
      .first();

    if (!donation) {
      return res.status(404).json({ error: 'Payment not found' });
    }

    if (donation.status === 'successful') {
      return res.json({ 
        status: 'success', 
        message: 'Payment already verified',
        donation 
      });
    }

    // Verify with payment gateway
    let verificationResult;
    switch (donation.payment_method) {
      case 'paystack':
        verificationResult = await verifyPaystackPayment(reference);
        break;
      case 'flutterwave':
        verificationResult = await verifyFlutterwavePayment(reference);
        break;
      case 'opay':
        verificationResult = await verifyOpayPayment(reference);
        break;
      default:
        throw new Error('Unsupported payment method');
    }

    if (verificationResult.success) {
      await handleSuccessfulPayment(reference, donation.payment_method, verificationResult.data);
      res.json({ status: 'success', message: 'Payment verified successfully' });
    } else {
      res.status(400).json({ status: 'failed', message: 'Payment verification failed' });
    }
  } catch (error) {
    logger.error('Payment verification error', { error: error.message });
    res.status(500).json({ error: 'Payment verification failed' });
  }
});

// Get donation history
router.get('/donations', async (req, res) => {
  try {
    const { page = 1, limit = 20, status, council_id, project_id } = req.query;
    const offset = (page - 1) * limit;

    let query = db('donations')
      .select(
        'donations.*',
        'councils.name as council_name',
        'projects.title as project_title'
      )
      .leftJoin('councils', 'donations.council_id', 'councils.id')
      .leftJoin('projects', 'donations.project_id', 'projects.id')
      .orderBy('donations.created_at', 'desc')
      .limit(limit)
      .offset(offset);

    // Apply filters
    if (req.user) {
      query = query.where('donations.donor_id', req.user.id);
    }

    if (status) {
      query = query.where('donations.status', status);
    }

    if (council_id) {
      query = query.where('donations.council_id', council_id);
    }

    if (project_id) {
      query = query.where('donations.project_id', project_id);
    }

    const donations = await query;

    // Get total count
    let countQuery = db('donations').count('* as total');
    if (req.user) {
      countQuery = countQuery.where('donor_id', req.user.id);
    }
    if (status) countQuery = countQuery.where('status', status);
    if (council_id) countQuery = countQuery.where('council_id', council_id);
    if (project_id) countQuery = countQuery.where('project_id', project_id);

    const [{ total }] = await countQuery;

    res.json({
      donations,
      pagination: {
        page: parseInt(page),
        limit: parseInt(limit),
        total: parseInt(total),
        pages: Math.ceil(total / limit)
      }
    });
  } catch (error) {
    logger.error('Get donations error', { error: error.message });
    res.status(500).json({ error: 'Failed to get donations' });
  }
});

// Helper functions for payment gateways

const initiatePaystackPayment = async (donation) => {
  try {
    const response = await axios.post(
      'https://api.paystack.co/transaction/initialize',
      {
        email: donation.donor_email || 'anonymous@ssvp-lagosconnect.org',
        amount: donation.amount * 100, // Convert to kobo
        reference: donation.payment_reference,
        callback_url: `${process.env.FRONTEND_URL}/payment/callback`,
        metadata: {
          donation_id: donation.id,
          council_id: donation.council_id,
          project_id: donation.project_id,
          donor_name: donation.donor_name
        }
      },
      {
        headers: {
          Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}`,
          'Content-Type': 'application/json'
        }
      }
    );

    return {
      reference: response.data.data.reference,
      authorization_url: response.data.data.authorization_url,
      access_code: response.data.data.access_code,
      metadata: response.data.data
    };
  } catch (error) {
    logger.error('Paystack initialization error', { error: error.message });
    throw new Error('Failed to initialize Paystack payment');
  }
};

const initiateFlutterwavePayment = async (donation) => {
  try {
    const response = await axios.post(
      'https://api.flutterwave.com/v3/payments',
      {
        tx_ref: donation.payment_reference,
        amount: donation.amount,
        currency: 'NGN',
        redirect_url: `${process.env.FRONTEND_URL}/payment/callback`,
        customer: {
          email: donation.donor_email || 'anonymous@ssvp-lagosconnect.org',
          name: donation.donor_name || 'Anonymous Donor',
          phonenumber: donation.donor_phone || ''
        },
        customizations: {
          title: 'SSVP LagosConnect Donation',
          description: 'Charitable donation to SSVP',
          logo: `${process.env.FRONTEND_URL}/logo.png`
        },
        meta: {
          donation_id: donation.id,
          council_id: donation.council_id,
          project_id: donation.project_id
        }
      },
      {
        headers: {
          Authorization: `Bearer ${process.env.FLUTTERWAVE_SECRET_KEY}`,
          'Content-Type': 'application/json'
        }
      }
    );

    return {
      reference: response.data.data.tx_ref,
      authorization_url: response.data.data.link,
      metadata: response.data.data
    };
  } catch (error) {
    logger.error('Flutterwave initialization error', { error: error.message });
    throw new Error('Failed to initialize Flutterwave payment');
  }
};

const initiateOpayPayment = async (donation) => {
  // OPay implementation would go here
  // This is a placeholder as OPay API details would need to be confirmed
  throw new Error('OPay integration not yet implemented');
};

const verifyPaystackPayment = async (reference) => {
  try {
    const response = await axios.get(
      `https://api.paystack.co/transaction/verify/${reference}`,
      {
        headers: {
          Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}`
        }
      }
    );

    return {
      success: response.data.data.status === 'success',
      data: response.data.data
    };
  } catch (error) {
    logger.error('Paystack verification error', { error: error.message });
    return { success: false, data: null };
  }
};

const verifyFlutterwavePayment = async (reference) => {
  try {
    const response = await axios.get(
      `https://api.flutterwave.com/v3/transactions/verify_by_reference?tx_ref=${reference}`,
      {
        headers: {
          Authorization: `Bearer ${process.env.FLUTTERWAVE_SECRET_KEY}`
        }
      }
    );

    return {
      success: response.data.data.status === 'successful',
      data: response.data.data
    };
  } catch (error) {
    logger.error('Flutterwave verification error', { error: error.message });
    return { success: false, data: null };
  }
};

const verifyOpayPayment = async (reference) => {
  // OPay verification would go here
  return { success: false, data: null };
};

const handleSuccessfulPayment = async (reference, gateway, gatewayData) => {
  try {
    const donation = await db('donations')
      .where({ payment_reference: reference })
      .first();

    if (!donation) {
      logger.error('Donation not found for successful payment', { reference });
      return;
    }

    if (donation.status === 'successful') {
      logger.info('Payment already processed', { reference });
      return;
    }

    // Update donation status
    await db('donations')
      .where({ id: donation.id })
      .update({
        status: 'successful',
        payment_date: new Date(),
        gateway_reference: gatewayData.reference || gatewayData.tx_ref,
        payment_metadata: JSON.stringify(gatewayData)
      });

    // Update project raised amount if applicable
    if (donation.project_id) {
      await db('projects')
        .where({ id: donation.project_id })
        .increment('raised_amount', donation.amount);
    }

    // Send receipt email
    if (donation.donor_email && !donation.is_anonymous) {
      const council = await db('councils').where({ id: donation.council_id }).first();
      const project = donation.project_id 
        ? await db('projects').where({ id: donation.project_id }).first()
        : null;

      await sendEmail({
        to: donation.donor_email,
        template: 'donation_receipt',
        data: {
          donor_name: donation.donor_name,
          amount: donation.amount,
          reference: donation.payment_reference,
          date: donation.payment_date,
          beneficiary: council.name,
          project: project?.title,
          message: donation.message
        }
      });
    }

    // Create audit log
    await createAuditLog(
      donation.donor_id,
      'payment_successful',
      'donation',
      donation.id,
      { status: 'pending' },
      { status: 'successful', amount: donation.amount }
    );

    logger.info('Payment processed successfully', { 
      donationId: donation.id,
      reference,
      amount: donation.amount
    });
  } catch (error) {
    logger.error('Handle successful payment error', { error: error.message, reference });
  }
};

module.exports = router;
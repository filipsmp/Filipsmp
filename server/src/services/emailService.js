const nodemailer = require('nodemailer');
const logger = require('../config/logger');

// Create transporter
const transporter = nodemailer.createTransporter({
  host: process.env.SMTP_HOST,
  port: process.env.SMTP_PORT,
  secure: process.env.SMTP_PORT == 465, // true for 465, false for other ports
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS
  }
});

// Verify transporter configuration
transporter.verify((error, success) => {
  if (error) {
    logger.error('Email transporter configuration error', { error: error.message });
  } else {
    logger.info('Email transporter is ready to send messages');
  }
});

// Email templates
const templates = {
  verification: (data) => ({
    subject: 'Welcome to SSVP LagosConnect - Verify Your Account',
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <div style="background-color: #007bff; color: white; padding: 20px; text-align: center;">
          <h1>Welcome to SSVP LagosConnect</h1>
          <p>Connecting Every Vincentian Heart</p>
        </div>
        
        <div style="padding: 30px; background-color: #f8f9fa;">
          <h2>Hello ${data.name},</h2>
          
          <p>Thank you for joining SSVP LagosConnect! We're excited to have you as part of our community dedicated to serving those in need.</p>
          
          <p>To complete your registration and start connecting with fellow Vincentians, please verify your email address by clicking the button below:</p>
          
          <div style="text-align: center; margin: 30px 0;">
            <a href="${data.verification_link}" 
               style="background-color: #007bff; color: white; padding: 12px 30px; text-decoration: none; border-radius: 5px; display: inline-block;">
              Verify My Account
            </a>
          </div>
          
          <p>If the button doesn't work, you can copy and paste this link into your browser:</p>
          <p style="word-break: break-all; color: #007bff;">${data.verification_link}</p>
          
          <p>This verification link will expire in 24 hours for security reasons.</p>
          
          <hr style="margin: 30px 0; border: none; border-top: 1px solid #dee2e6;">
          
          <p><strong>What's Next?</strong></p>
          <ul>
            <li>Complete your profile setup</li>
            <li>Join your local conference</li>
            <li>Start participating in charitable activities</li>
            <li>Connect with fellow Vincentians</li>
          </ul>
          
          <p>If you didn't create this account, please ignore this email.</p>
          
          <p>God bless,<br>The SSVP LagosConnect Team</p>
        </div>
        
        <div style="background-color: #343a40; color: white; padding: 20px; text-align: center; font-size: 12px;">
          <p>Society of St. Vincent de Paul - Lagos Central Council</p>
          <p>This is an automated message. Please do not reply to this email.</p>
        </div>
      </div>
    `
  }),

  donation_receipt: (data) => ({
    subject: `Donation Receipt - Thank You for Your Generosity`,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <div style="background-color: #28a745; color: white; padding: 20px; text-align: center;">
          <h1>Thank You for Your Donation!</h1>
          <p>Your generosity makes a difference</p>
        </div>
        
        <div style="padding: 30px; background-color: #f8f9fa;">
          <h2>Dear ${data.donor_name || 'Anonymous Donor'},</h2>
          
          <p>Thank you for your generous donation to SSVP LagosConnect. Your contribution helps us continue our mission of serving those in need.</p>
          
          <div style="background-color: white; padding: 20px; border-radius: 5px; margin: 20px 0;">
            <h3>Donation Details</h3>
            <table style="width: 100%; border-collapse: collapse;">
              <tr>
                <td style="padding: 8px; border-bottom: 1px solid #dee2e6;"><strong>Amount:</strong></td>
                <td style="padding: 8px; border-bottom: 1px solid #dee2e6;">₦${data.amount.toLocaleString()}</td>
              </tr>
              <tr>
                <td style="padding: 8px; border-bottom: 1px solid #dee2e6;"><strong>Reference:</strong></td>
                <td style="padding: 8px; border-bottom: 1px solid #dee2e6;">${data.reference}</td>
              </tr>
              <tr>
                <td style="padding: 8px; border-bottom: 1px solid #dee2e6;"><strong>Date:</strong></td>
                <td style="padding: 8px; border-bottom: 1px solid #dee2e6;">${new Date(data.date).toLocaleDateString()}</td>
              </tr>
              <tr>
                <td style="padding: 8px; border-bottom: 1px solid #dee2e6;"><strong>Beneficiary:</strong></td>
                <td style="padding: 8px; border-bottom: 1px solid #dee2e6;">${data.beneficiary}</td>
              </tr>
              ${data.project ? `
              <tr>
                <td style="padding: 8px; border-bottom: 1px solid #dee2e6;"><strong>Project:</strong></td>
                <td style="padding: 8px; border-bottom: 1px solid #dee2e6;">${data.project}</td>
              </tr>
              ` : ''}
            </table>
          </div>
          
          ${data.message ? `
          <div style="background-color: #e9ecef; padding: 15px; border-radius: 5px; margin: 20px 0;">
            <h4>Your Message:</h4>
            <p style="font-style: italic;">"${data.message}"</p>
          </div>
          ` : ''}
          
          <p>Your donation will be used to support our various charitable activities including:</p>
          <ul>
            <li>Emergency assistance for families in need</li>
            <li>Medical aid and healthcare support</li>
            <li>Educational scholarships and school supplies</li>
            <li>Food programs and nutrition support</li>
            <li>Housing and shelter assistance</li>
          </ul>
          
          <p>We will keep you updated on how your donation is making an impact in our community.</p>
          
          <p>May God bless you for your kindness and generosity.</p>
          
          <p>In Christ,<br>The SSVP LagosConnect Team</p>
        </div>
        
        <div style="background-color: #343a40; color: white; padding: 20px; text-align: center; font-size: 12px;">
          <p>Society of St. Vincent de Paul - Lagos Central Council</p>
          <p>Tax-deductible receipt available upon request</p>
        </div>
      </div>
    `
  }),

  password_reset: (data) => ({
    subject: 'Reset Your SSVP LagosConnect Password',
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <div style="background-color: #dc3545; color: white; padding: 20px; text-align: center;">
          <h1>Password Reset Request</h1>
        </div>
        
        <div style="padding: 30px; background-color: #f8f9fa;">
          <h2>Hello ${data.name},</h2>
          
          <p>We received a request to reset your password for your SSVP LagosConnect account.</p>
          
          <p>If you made this request, click the button below to reset your password:</p>
          
          <div style="text-align: center; margin: 30px 0;">
            <a href="${data.reset_link}" 
               style="background-color: #dc3545; color: white; padding: 12px 30px; text-decoration: none; border-radius: 5px; display: inline-block;">
              Reset My Password
            </a>
          </div>
          
          <p>If the button doesn't work, you can copy and paste this link into your browser:</p>
          <p style="word-break: break-all; color: #dc3545;">${data.reset_link}</p>
          
          <p><strong>Important:</strong> This link will expire in 1 hour for security reasons.</p>
          
          <p>If you didn't request a password reset, please ignore this email. Your password will remain unchanged.</p>
          
          <p>For security reasons, we recommend:</p>
          <ul>
            <li>Using a strong, unique password</li>
            <li>Enabling two-factor authentication</li>
            <li>Not sharing your login credentials</li>
          </ul>
          
          <p>If you continue to have problems, please contact our support team.</p>
          
          <p>God bless,<br>The SSVP LagosConnect Team</p>
        </div>
        
        <div style="background-color: #343a40; color: white; padding: 20px; text-align: center; font-size: 12px;">
          <p>Society of St. Vincent de Paul - Lagos Central Council</p>
          <p>This is an automated message. Please do not reply to this email.</p>
        </div>
      </div>
    `
  }),

  event_reminder: (data) => ({
    subject: `Reminder: ${data.event_title} - Tomorrow`,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <div style="background-color: #17a2b8; color: white; padding: 20px; text-align: center;">
          <h1>Event Reminder</h1>
        </div>
        
        <div style="padding: 30px; background-color: #f8f9fa;">
          <h2>Hello ${data.name},</h2>
          
          <p>This is a friendly reminder about the upcoming event you registered for:</p>
          
          <div style="background-color: white; padding: 20px; border-radius: 5px; margin: 20px 0; border-left: 4px solid #17a2b8;">
            <h3>${data.event_title}</h3>
            <p><strong>Date:</strong> ${new Date(data.event_date).toLocaleDateString()}</p>
            <p><strong>Time:</strong> ${data.event_time}</p>
            <p><strong>Location:</strong> ${data.location}</p>
            ${data.instructions ? `<p><strong>Instructions:</strong> ${data.instructions}</p>` : ''}
          </div>
          
          <p>We're looking forward to seeing you there! Your participation makes a real difference in our community.</p>
          
          ${data.requirements && data.requirements.length > 0 ? `
          <div style="background-color: #fff3cd; padding: 15px; border-radius: 5px; margin: 20px 0;">
            <h4>Please Remember to Bring:</h4>
            <ul>
              ${data.requirements.map(req => `<li>${req}</li>`).join('')}
            </ul>
          </div>
          ` : ''}
          
          <p>If you can no longer attend, please let us know as soon as possible so we can update our records.</p>
          
          <p>Thank you for your commitment to serving others.</p>
          
          <p>In service,<br>The SSVP LagosConnect Team</p>
        </div>
        
        <div style="background-color: #343a40; color: white; padding: 20px; text-align: center; font-size: 12px;">
          <p>Society of St. Vincent de Paul - Lagos Central Council</p>
        </div>
      </div>
    `
  })
};

const sendEmail = async ({ to, subject, template, data, attachments = [] }) => {
  try {
    let emailContent;
    
    if (template && templates[template]) {
      emailContent = templates[template](data);
      subject = emailContent.subject;
    } else {
      emailContent = { html: data.html || data.text };
    }

    const mailOptions = {
      from: `${process.env.FROM_NAME} <${process.env.FROM_EMAIL}>`,
      to,
      subject,
      html: emailContent.html,
      attachments
    };

    const result = await transporter.sendMail(mailOptions);
    
    logger.info('Email sent successfully', { 
      to, 
      subject, 
      messageId: result.messageId 
    });
    
    return result;
  } catch (error) {
    logger.error('Email sending failed', { 
      error: error.message, 
      to, 
      subject 
    });
    throw error;
  }
};

const sendBulkEmail = async (recipients, { subject, template, data, attachments = [] }) => {
  const results = [];
  
  for (const recipient of recipients) {
    try {
      const result = await sendEmail({
        to: recipient.email,
        subject,
        template,
        data: { ...data, name: recipient.name },
        attachments
      });
      
      results.push({ 
        email: recipient.email, 
        success: true, 
        messageId: result.messageId 
      });
    } catch (error) {
      results.push({ 
        email: recipient.email, 
        success: false, 
        error: error.message 
      });
    }
    
    // Add delay to avoid rate limiting
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  
  logger.info('Bulk email completed', { 
    total: recipients.length,
    successful: results.filter(r => r.success).length,
    failed: results.filter(r => !r.success).length
  });
  
  return results;
};

module.exports = {
  sendEmail,
  sendBulkEmail
};
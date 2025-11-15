const jwt = require('jsonwebtoken');
const db = require('../config/database');
const logger = require('../config/logger');
const { createAuditLog } = require('../middleware/audit');

const connectedUsers = new Map();
const activeRooms = new Map();

const chatHandler = (io) => {
  // Authentication middleware for Socket.IO
  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth.token;
      
      if (!token) {
        return next(new Error('Authentication error'));
      }

      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      const user = await db('users')
        .select('id', 'full_name', 'email', 'role', 'council_id', 'is_active', 'is_verified')
        .where({ id: decoded.userId, is_active: true })
        .first();

      if (!user) {
        return next(new Error('User not found'));
      }

      socket.user = user;
      next();
    } catch (error) {
      logger.error('Socket authentication error', { error: error.message });
      next(new Error('Authentication error'));
    }
  });

  io.on('connection', (socket) => {
    logger.info('User connected to chat', { 
      userId: socket.user.id, 
      socketId: socket.id 
    });

    // Store connected user
    connectedUsers.set(socket.user.id, {
      socketId: socket.id,
      user: socket.user,
      connectedAt: new Date()
    });

    // Join user to appropriate rooms based on their role and council
    joinUserToRooms(socket);

    // Handle joining specific channels
    socket.on('join_channel', async (data) => {
      try {
        const { channelType, channelId } = data;
        
        // Validate user access to channel
        const hasAccess = await validateChannelAccess(socket.user, channelType, channelId);
        
        if (!hasAccess) {
          socket.emit('error', { message: 'Access denied to this channel' });
          return;
        }

        const roomName = `${channelType}_${channelId}`;
        socket.join(roomName);
        
        // Track active room
        if (!activeRooms.has(roomName)) {
          activeRooms.set(roomName, new Set());
        }
        activeRooms.get(roomName).add(socket.user.id);

        // Send recent messages
        const recentMessages = await getRecentMessages(channelType, channelId);
        socket.emit('recent_messages', recentMessages);

        logger.info('User joined channel', { 
          userId: socket.user.id, 
          channelType, 
          channelId 
        });
      } catch (error) {
        logger.error('Join channel error', { error: error.message });
        socket.emit('error', { message: 'Failed to join channel' });
      }
    });

    // Handle sending messages
    socket.on('send_message', async (data) => {
      try {
        const { channelType, channelId, message, messageType = 'text', attachments = [] } = data;

        // Validate message
        if (!message || message.trim().length === 0) {
          socket.emit('error', { message: 'Message cannot be empty' });
          return;
        }

        if (message.length > 2000) {
          socket.emit('error', { message: 'Message too long (max 2000 characters)' });
          return;
        }

        // Validate user access
        const hasAccess = await validateChannelAccess(socket.user, channelType, channelId);
        if (!hasAccess) {
          socket.emit('error', { message: 'Access denied to this channel' });
          return;
        }

        // Check for moderation (basic profanity filter)
        const isModerated = await moderateMessage(message);

        // Save message to database
        const [savedMessage] = await db('chat_messages').insert({
          sender_id: socket.user.id,
          council_id: channelType === 'council_specific' ? channelId : null,
          channel_type: channelType,
          channel_id: channelId,
          message: message.trim(),
          message_type: messageType,
          attachments: JSON.stringify(attachments),
          is_moderated: isModerated
        }).returning('*');

        // Get sender info
        const messageWithSender = {
          ...savedMessage,
          sender: {
            id: socket.user.id,
            full_name: socket.user.full_name,
            role: socket.user.role
          },
          created_at: savedMessage.created_at
        };

        // Broadcast message to room
        const roomName = `${channelType}_${channelId}`;
        io.to(roomName).emit('new_message', messageWithSender);

        // Create audit log for important channels
        if (channelType === 'general' || messageType === 'announcement') {
          await createAuditLog(
            socket.user.id,
            'message_sent',
            'chat_message',
            savedMessage.id,
            null,
            { channelType, channelId, messageType }
          );
        }

        logger.info('Message sent', { 
          userId: socket.user.id, 
          messageId: savedMessage.id,
          channelType,
          channelId
        });
      } catch (error) {
        logger.error('Send message error', { error: error.message });
        socket.emit('error', { message: 'Failed to send message' });
      }
    });

    // Handle message reactions
    socket.on('react_to_message', async (data) => {
      try {
        const { messageId, reaction } = data;

        const message = await db('chat_messages').where({ id: messageId }).first();
        if (!message) {
          socket.emit('error', { message: 'Message not found' });
          return;
        }

        // Validate access to the message's channel
        const hasAccess = await validateChannelAccess(socket.user, message.channel_type, message.channel_id);
        if (!hasAccess) {
          socket.emit('error', { message: 'Access denied' });
          return;
        }

        // Update reactions
        const reactions = JSON.parse(message.reactions || '{}');
        if (!reactions[reaction]) {
          reactions[reaction] = [];
        }

        const userIndex = reactions[reaction].indexOf(socket.user.id);
        if (userIndex > -1) {
          // Remove reaction
          reactions[reaction].splice(userIndex, 1);
          if (reactions[reaction].length === 0) {
            delete reactions[reaction];
          }
        } else {
          // Add reaction
          reactions[reaction].push(socket.user.id);
        }

        await db('chat_messages')
          .where({ id: messageId })
          .update({ reactions: JSON.stringify(reactions) });

        // Broadcast reaction update
        const roomName = `${message.channel_type}_${message.channel_id}`;
        io.to(roomName).emit('message_reaction_updated', {
          messageId,
          reactions
        });
      } catch (error) {
        logger.error('React to message error', { error: error.message });
        socket.emit('error', { message: 'Failed to react to message' });
      }
    });

    // Handle typing indicators
    socket.on('typing_start', (data) => {
      const { channelType, channelId } = data;
      const roomName = `${channelType}_${channelId}`;
      socket.to(roomName).emit('user_typing', {
        userId: socket.user.id,
        userName: socket.user.full_name
      });
    });

    socket.on('typing_stop', (data) => {
      const { channelType, channelId } = data;
      const roomName = `${channelType}_${channelId}`;
      socket.to(roomName).emit('user_stopped_typing', {
        userId: socket.user.id
      });
    });

    // Handle disconnection
    socket.on('disconnect', () => {
      logger.info('User disconnected from chat', { 
        userId: socket.user.id, 
        socketId: socket.id 
      });

      // Remove from connected users
      connectedUsers.delete(socket.user.id);

      // Remove from active rooms
      activeRooms.forEach((users, roomName) => {
        users.delete(socket.user.id);
        if (users.size === 0) {
          activeRooms.delete(roomName);
        }
      });
    });
  });
};

const joinUserToRooms = (socket) => {
  const user = socket.user;

  // Everyone joins general chat
  socket.join('general_all');

  // Join council-specific rooms based on role and hierarchy
  if (user.council_id) {
    socket.join(`council_specific_${user.council_id}`);

    // If user is in a conference, also join the particular council room
    if (user.role.startsWith('conference_')) {
      // Get parent council (particular council)
      db('councils')
        .where({ id: user.council_id })
        .first()
        .then(council => {
          if (council && council.parent_id) {
            socket.join(`council_specific_${council.parent_id}`);
          }
        });
    }
  }

  // Admins join additional rooms
  if (user.role === 'lagos_central_admin') {
    socket.join('admin_lagos_central');
  } else if (user.role === 'particular_council_admin') {
    socket.join('admin_particular_council');
  }
};

const validateChannelAccess = async (user, channelType, channelId) => {
  try {
    switch (channelType) {
      case 'general':
        return true; // Everyone has access to general chat

      case 'council_specific':
        if (user.role === 'lagos_central_admin') return true;
        
        // Check if user belongs to this council or its parent/children
        if (user.council_id === channelId) return true;

        // Check hierarchy access
        const council = await db('councils').where({ id: channelId }).first();
        if (!council) return false;

        // Particular council admin can access their conferences
        if (user.role === 'particular_council_admin' && council.parent_id === user.council_id) {
          return true;
        }

        // Conference members can access their particular council
        if (user.role.startsWith('conference_') && council.id === user.council_id) {
          const userCouncil = await db('councils').where({ id: user.council_id }).first();
          return userCouncil && userCouncil.parent_id === channelId;
        }

        return false;

      case 'project_specific':
        // Check if user has access to the project's council
        const project = await db('projects').where({ id: channelId }).first();
        if (!project) return false;
        
        return await validateChannelAccess(user, 'council_specific', project.council_id);

      case 'private':
        // Private channels require explicit permission (implement as needed)
        return false;

      default:
        return false;
    }
  } catch (error) {
    logger.error('Channel access validation error', { error: error.message });
    return false;
  }
};

const getRecentMessages = async (channelType, channelId, limit = 50) => {
  try {
    const messages = await db('chat_messages')
      .select(
        'chat_messages.*',
        'users.full_name as sender_name',
        'users.role as sender_role'
      )
      .join('users', 'chat_messages.sender_id', 'users.id')
      .where({
        'chat_messages.channel_type': channelType,
        'chat_messages.channel_id': channelId
      })
      .where('chat_messages.is_moderated', false)
      .orderBy('chat_messages.created_at', 'desc')
      .limit(limit);

    return messages.reverse().map(msg => ({
      ...msg,
      sender: {
        id: msg.sender_id,
        full_name: msg.sender_name,
        role: msg.sender_role
      },
      attachments: JSON.parse(msg.attachments || '[]'),
      reactions: JSON.parse(msg.reactions || '{}')
    }));
  } catch (error) {
    logger.error('Get recent messages error', { error: error.message });
    return [];
  }
};

const moderateMessage = async (message) => {
  // Basic profanity filter - in production, use a more sophisticated service
  const profanityWords = ['spam', 'scam', 'fraud']; // Add more as needed
  const lowerMessage = message.toLowerCase();
  
  return profanityWords.some(word => lowerMessage.includes(word));
};

// Utility function to send system announcements
const sendSystemAnnouncement = async (channelType, channelId, message, senderRole = 'system') => {
  try {
    const [savedMessage] = await db('chat_messages').insert({
      sender_id: null, // System message
      council_id: channelType === 'council_specific' ? channelId : null,
      channel_type: channelType,
      channel_id: channelId,
      message,
      message_type: 'announcement',
      is_moderated: false
    }).returning('*');

    const messageWithSender = {
      ...savedMessage,
      sender: {
        id: null,
        full_name: 'System',
        role: senderRole
      }
    };

    // Broadcast to all connected clients in the room
    const roomName = `${channelType}_${channelId}`;
    // Note: This requires access to the io instance
    // In practice, you'd store the io instance globally or pass it as needed
    
    return savedMessage;
  } catch (error) {
    logger.error('Send system announcement error', { error: error.message });
    throw error;
  }
};

module.exports = chatHandler;
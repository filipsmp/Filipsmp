const { AuthenticationError, ForbiddenError } = require('apollo-server-express');
const { withFilter } = require('graphql-subscriptions');
const { PubSub } = require('graphql-subscriptions');
const { createAuditLog } = require('../../middleware/audit');

const pubsub = new PubSub();

const chatResolvers = {
  Query: {
    chatMessages: async (parent, { channelType, channelId, pagination = {} }, { user, db }) => {
      if (!user) {
        throw new AuthenticationError('Authentication required');
      }

      // Validate channel access
      const hasAccess = await validateChannelAccess(user, channelType, channelId, db);
      if (!hasAccess) {
        throw new ForbiddenError('Access denied to this channel');
      }

      const { first = 50, after } = pagination;
      const offset = after ? parseInt(Buffer.from(after, 'base64').toString()) : 0;

      const messages = await db('chat_messages')
        .select(
          'chat_messages.*',
          'users.full_name as sender_name',
          'users.role as sender_role'
        )
        .leftJoin('users', 'chat_messages.sender_id', 'users.id')
        .where({
          'chat_messages.channel_type': channelType,
          'chat_messages.channel_id': channelId
        })
        .where('chat_messages.is_moderated', false)
        .orderBy('chat_messages.created_at', 'desc')
        .limit(first)
        .offset(offset);

      // Get total count
      const [{ total }] = await db('chat_messages')
        .count('* as total')
        .where({
          channel_type: channelType,
          channel_id: channelId,
          is_moderated: false
        });

      return {
        edges: messages.reverse().map((message, index) => ({
          node: {
            ...message,
            sender: message.sender_id ? {
              id: message.sender_id,
              full_name: message.sender_name,
              role: message.sender_role
            } : null,
            attachments: JSON.parse(message.attachments || '[]'),
            reactions: JSON.parse(message.reactions || '{}')
          },
          cursor: Buffer.from((offset + index + 1).toString()).toString('base64')
        })),
        pageInfo: {
          hasNextPage: messages.length === first,
          hasPreviousPage: offset > 0,
          startCursor: messages.length > 0 ? Buffer.from((offset + 1).toString()).toString('base64') : null,
          endCursor: messages.length > 0 ? Buffer.from((offset + messages.length).toString()).toString('base64') : null
        },
        totalCount: parseInt(total)
      };
    }
  },

  Mutation: {
    sendMessage: async (parent, { input }, { user, db }) => {
      if (!user) {
        throw new AuthenticationError('Authentication required');
      }

      const { channel_type, channel_id, message, message_type = 'text', attachments = [], reply_to } = input;

      // Validate message
      if (!message || message.trim().length === 0) {
        throw new Error('Message cannot be empty');
      }

      if (message.length > 2000) {
        throw new Error('Message too long (max 2000 characters)');
      }

      // Validate channel access
      const hasAccess = await validateChannelAccess(user, channel_type, channel_id, db);
      if (!hasAccess) {
        throw new ForbiddenError('Access denied to this channel');
      }

      // Check for moderation (basic profanity filter)
      const isModerated = await moderateMessage(message);

      // Save message to database
      const [savedMessage] = await db('chat_messages').insert({
        sender_id: user.id,
        council_id: channel_type === 'council_specific' ? channel_id : null,
        channel_type,
        channel_id,
        message: message.trim(),
        message_type: message_type.toLowerCase(),
        attachments: JSON.stringify(attachments),
        reply_to,
        is_moderated: isModerated
      }).returning('*');

      // Get complete message with sender info
      const messageWithSender = {
        ...savedMessage,
        sender: {
          id: user.id,
          full_name: user.full_name,
          role: user.role
        },
        attachments: JSON.parse(savedMessage.attachments || '[]'),
        reactions: JSON.parse(savedMessage.reactions || '{}')
      };

      // Publish to subscribers
      pubsub.publish('MESSAGE_ADDED', {
        messageAdded: messageWithSender,
        channelType: channel_type,
        channelId: channel_id
      });

      // Create audit log for important channels
      if (channel_type === 'general' || message_type === 'announcement') {
        await createAuditLog(
          user.id,
          'message_sent',
          'chat_message',
          savedMessage.id,
          null,
          { channel_type, channel_id, message_type }
        );
      }

      return messageWithSender;
    },

    reactToMessage: async (parent, { messageId, reaction }, { user, db }) => {
      if (!user) {
        throw new AuthenticationError('Authentication required');
      }

      const message = await db('chat_messages').where({ id: messageId }).first();
      if (!message) {
        throw new Error('Message not found');
      }

      // Validate access to the message's channel
      const hasAccess = await validateChannelAccess(user, message.channel_type, message.channel_id, db);
      if (!hasAccess) {
        throw new ForbiddenError('Access denied');
      }

      // Update reactions
      const reactions = JSON.parse(message.reactions || '{}');
      if (!reactions[reaction]) {
        reactions[reaction] = [];
      }

      const userIndex = reactions[reaction].indexOf(user.id);
      if (userIndex > -1) {
        // Remove reaction
        reactions[reaction].splice(userIndex, 1);
        if (reactions[reaction].length === 0) {
          delete reactions[reaction];
        }
      } else {
        // Add reaction
        reactions[reaction].push(user.id);
      }

      const [updatedMessage] = await db('chat_messages')
        .where({ id: messageId })
        .update({ reactions: JSON.stringify(reactions) })
        .returning('*');

      // Get complete message with sender info
      const sender = await db('users')
        .select('id', 'full_name', 'role')
        .where({ id: updatedMessage.sender_id })
        .first();

      const messageWithSender = {
        ...updatedMessage,
        sender,
        attachments: JSON.parse(updatedMessage.attachments || '[]'),
        reactions: JSON.parse(updatedMessage.reactions || '{}')
      };

      // Publish reaction update
      pubsub.publish('MESSAGE_REACTION_UPDATED', {
        messageReactionUpdated: {
          message_id: messageId,
          reactions: JSON.parse(updatedMessage.reactions || '{}')
        },
        channelType: message.channel_type,
        channelId: message.channel_id
      });

      return messageWithSender;
    }
  },

  Subscription: {
    messageAdded: {
      subscribe: withFilter(
        () => pubsub.asyncIterator(['MESSAGE_ADDED']),
        (payload, variables) => {
          return payload.channelType === variables.channelType && 
                 payload.channelId === variables.channelId;
        }
      )
    },

    messageReactionUpdated: {
      subscribe: withFilter(
        () => pubsub.asyncIterator(['MESSAGE_REACTION_UPDATED']),
        (payload, variables) => {
          return payload.channelType === variables.channelType && 
                 payload.channelId === variables.channelId;
        }
      )
    },

    userTyping: {
      subscribe: withFilter(
        () => pubsub.asyncIterator(['USER_TYPING']),
        (payload, variables) => {
          return payload.channelType === variables.channelType && 
                 payload.channelId === variables.channelId;
        }
      )
    }
  },

  ChatMessage: {
    sender: async (message, args, { db }) => {
      if (!message.sender_id) return null;
      
      return await db('users')
        .select('id', 'full_name', 'role')
        .where({ id: message.sender_id })
        .first();
    },

    council: async (message, args, { db }) => {
      if (!message.council_id) return null;
      
      return await db('councils').where({ id: message.council_id }).first();
    },

    reply_to: async (message, args, { db }) => {
      if (!message.reply_to) return null;
      
      return await db('chat_messages').where({ id: message.reply_to }).first();
    },

    moderated_by: async (message, args, { db }) => {
      if (!message.moderated_by) return null;
      
      return await db('users')
        .select('id', 'full_name', 'role')
        .where({ id: message.moderated_by })
        .first();
    },

    attachments: (message) => {
      return JSON.parse(message.attachments || '[]');
    },

    reactions: (message) => {
      return JSON.parse(message.reactions || '{}');
    },

    message_type: (message) => {
      return message.message_type.toUpperCase();
    }
  }
};

// Helper functions
const validateChannelAccess = async (user, channelType, channelId, db) => {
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
        if (user.role.startsWith('conference_')) {
          const userCouncil = await db('councils').where({ id: user.council_id }).first();
          return userCouncil && userCouncil.parent_id === channelId;
        }

        return false;

      case 'project_specific':
        // Check if user has access to the project's council
        const project = await db('projects').where({ id: channelId }).first();
        if (!project) return false;
        
        return await validateChannelAccess(user, 'council_specific', project.council_id, db);

      case 'private':
        // Private channels require explicit permission (implement as needed)
        return false;

      default:
        return false;
    }
  } catch (error) {
    return false;
  }
};

const moderateMessage = async (message) => {
  // Basic profanity filter - in production, use a more sophisticated service
  const profanityWords = ['spam', 'scam', 'fraud']; // Add more as needed
  const lowerMessage = message.toLowerCase();
  
  return profanityWords.some(word => lowerMessage.includes(word));
};

module.exports = chatResolvers;
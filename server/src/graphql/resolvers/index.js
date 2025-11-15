const { GraphQLDateTime, GraphQLJSON } = require('graphql-scalars');
const userResolvers = require('./userResolvers');
const councilResolvers = require('./councilResolvers');
const projectResolvers = require('./projectResolvers');
const donationResolvers = require('./donationResolvers');
const eventResolvers = require('./eventResolvers');
const chatResolvers = require('./chatResolvers');
const prayerResolvers = require('./prayerResolvers');
const badgeResolvers = require('./badgeResolvers');
const financialResolvers = require('./financialResolvers');
const analyticsResolvers = require('./analyticsResolvers');

const resolvers = {
  DateTime: GraphQLDateTime,
  JSON: GraphQLJSON,

  Query: {
    ...userResolvers.Query,
    ...councilResolvers.Query,
    ...projectResolvers.Query,
    ...donationResolvers.Query,
    ...eventResolvers.Query,
    ...chatResolvers.Query,
    ...prayerResolvers.Query,
    ...badgeResolvers.Query,
    ...financialResolvers.Query,
    ...analyticsResolvers.Query,
  },

  Mutation: {
    ...userResolvers.Mutation,
    ...councilResolvers.Mutation,
    ...projectResolvers.Mutation,
    ...donationResolvers.Mutation,
    ...eventResolvers.Mutation,
    ...chatResolvers.Mutation,
    ...prayerResolvers.Mutation,
    ...badgeResolvers.Mutation,
    ...financialResolvers.Mutation,
  },

  Subscription: {
    ...chatResolvers.Subscription,
    ...donationResolvers.Subscription,
    ...eventResolvers.Subscription,
  },

  // Type resolvers
  User: userResolvers.User,
  Council: councilResolvers.Council,
  Project: projectResolvers.Project,
  Donation: donationResolvers.Donation,
  Event: eventResolvers.Event,
  EventRegistration: eventResolvers.EventRegistration,
  ChatMessage: chatResolvers.ChatMessage,
  PrayerRequest: prayerResolvers.PrayerRequest,
  VolunteerBadge: badgeResolvers.VolunteerBadge,
  UserBadge: badgeResolvers.UserBadge,
  FinancialDocument: financialResolvers.FinancialDocument,
};

module.exports = resolvers;
const { gql } = require('apollo-server-express');

const typeDefs = gql`
  scalar DateTime
  scalar JSON

  type Query {
    # User queries
    me: User
    users(filters: UserFilters, pagination: PaginationInput): UserConnection
    
    # Council queries
    councils(filters: CouncilFilters, pagination: PaginationInput): CouncilConnection
    council(id: ID!): Council
    councilHierarchy: [Council!]!
    
    # Project queries
    projects(filters: ProjectFilters, pagination: PaginationInput): ProjectConnection
    project(id: ID!): Project
    featuredProjects(limit: Int = 6): [Project!]!
    
    # Donation queries
    donations(filters: DonationFilters, pagination: PaginationInput): DonationConnection
    donation(id: ID!): Donation
    donationStats(councilId: ID, projectId: ID, timeframe: String): DonationStats
    
    # Event queries
    events(filters: EventFilters, pagination: PaginationInput): EventConnection
    event(id: ID!): Event
    upcomingEvents(limit: Int = 10): [Event!]!
    
    # Chat queries
    chatMessages(channelType: String!, channelId: String!, pagination: PaginationInput): ChatMessageConnection
    
    # Prayer request queries
    prayerRequests(filters: PrayerRequestFilters, pagination: PaginationInput): PrayerRequestConnection
    
    # Badge queries
    volunteerBadges: [VolunteerBadge!]!
    userBadges(userId: ID!): [UserBadge!]!
    
    # Financial document queries
    financialDocuments(filters: FinancialDocumentFilters, pagination: PaginationInput): FinancialDocumentConnection
    
    # Analytics queries
    dashboardStats(councilId: ID): DashboardStats
    impactMetrics(councilId: ID, timeframe: String): ImpactMetrics
  }

  type Mutation {
    # User mutations
    updateProfile(input: UpdateProfileInput!): User!
    changePassword(input: ChangePasswordInput!): Boolean!
    
    # Council mutations
    createCouncil(input: CreateCouncilInput!): Council!
    updateCouncil(id: ID!, input: UpdateCouncilInput!): Council!
    verifyCouncil(id: ID!): Council!
    
    # Project mutations
    createProject(input: CreateProjectInput!): Project!
    updateProject(id: ID!, input: UpdateProjectInput!): Project!
    deleteProject(id: ID!): Boolean!
    
    # Event mutations
    createEvent(input: CreateEventInput!): Event!
    updateEvent(id: ID!, input: UpdateEventInput!): Event!
    deleteEvent(id: ID!): Boolean!
    registerForEvent(eventId: ID!): EventRegistration!
    updateEventRegistration(id: ID!, input: UpdateEventRegistrationInput!): EventRegistration!
    
    # Chat mutations
    sendMessage(input: SendMessageInput!): ChatMessage!
    reactToMessage(messageId: ID!, reaction: String!): ChatMessage!
    
    # Prayer request mutations
    createPrayerRequest(input: CreatePrayerRequestInput!): PrayerRequest!
    updatePrayerRequest(id: ID!, input: UpdatePrayerRequestInput!): PrayerRequest!
    prayForRequest(id: ID!): PrayerRequest!
    
    # Badge mutations
    awardBadge(userId: ID!, badgeId: ID!, context: JSON): UserBadge!
  }

  type Subscription {
    # Chat subscriptions
    messageAdded(channelType: String!, channelId: String!): ChatMessage!
    messageReactionUpdated(channelType: String!, channelId: String!): MessageReactionUpdate!
    userTyping(channelType: String!, channelId: String!): TypingIndicator!
    
    # Real-time updates
    donationReceived(councilId: ID): Donation!
    eventRegistrationAdded(eventId: ID!): EventRegistration!
  }

  # User types
  type User {
    id: ID!
    full_name: String!
    email: String!
    phone: String
    role: UserRole!
    council: Council
    is_verified: Boolean!
    is_active: Boolean!
    profile_data: JSON
    badges: [UserBadge!]!
    volunteer_hours: Float
    donations_count: Int
    events_attended: Int
    created_at: DateTime!
    last_login_at: DateTime
  }

  enum UserRole {
    LAGOS_CENTRAL_ADMIN
    PARTICULAR_COUNCIL_ADMIN
    CONFERENCE_PRESIDENT
    CONFERENCE_TREASURER
    CONFERENCE_SECRETARY
    CONFERENCE_MEMBER
    VOLUNTEER
    DONOR
    AUDITOR
  }

  input UserFilters {
    role: UserRole
    council_id: ID
    is_verified: Boolean
    is_active: Boolean
    search: String
  }

  input UpdateProfileInput {
    full_name: String
    phone: String
    profile_data: JSON
  }

  input ChangePasswordInput {
    current_password: String!
    new_password: String!
  }

  # Council types
  type Council {
    id: ID!
    name: String!
    type: CouncilType!
    parent: Council
    children: [Council!]!
    state: String!
    address: String!
    phone: String
    email: String
    bank_accounts: [BankAccount!]!
    is_verified: Boolean!
    is_active: Boolean!
    officers: [Officer!]!
    description: String
    latitude: Float
    longitude: Float
    projects: [Project!]!
    events: [Event!]!
    members_count: Int
    total_donations: Float
    active_projects_count: Int
    created_at: DateTime!
  }

  enum CouncilType {
    LAGOS_CENTRAL
    PARTICULAR
    CONFERENCE
  }

  type BankAccount {
    bank_name: String!
    account_number: String!
    account_name: String!
    is_verified: Boolean!
  }

  type Officer {
    name: String!
    position: String!
    email: String
    phone: String
  }

  input CouncilFilters {
    type: CouncilType
    parent_id: ID
    state: String
    is_verified: Boolean
    is_active: Boolean
    search: String
  }

  input CreateCouncilInput {
    name: String!
    type: CouncilType!
    parent_id: ID
    state: String!
    address: String!
    phone: String
    email: String
    description: String
    latitude: Float
    longitude: Float
    officers: [OfficerInput!]!
  }

  input UpdateCouncilInput {
    name: String
    address: String
    phone: String
    email: String
    description: String
    latitude: Float
    longitude: Float
    officers: [OfficerInput!]
  }

  input OfficerInput {
    name: String!
    position: String!
    email: String
    phone: String
  }

  # Project types
  type Project {
    id: ID!
    title: String!
    description: String!
    category: ProjectCategory!
    council: Council!
    created_by: User!
    target_amount: Float!
    raised_amount: Float!
    status: ProjectStatus!
    start_date: DateTime
    end_date: DateTime
    beneficiaries_data: JSON
    beneficiaries_count: Int!
    images: [ProjectImage!]!
    documents: [ProjectDocument!]!
    is_featured: Boolean!
    allow_anonymous_donations: Boolean!
    impact_report: String
    donations: [Donation!]!
    progress_percentage: Float!
    days_remaining: Int
    created_at: DateTime!
    updated_at: DateTime!
  }

  enum ProjectCategory {
    FLOOD_RELIEF
    MEDICAL_AID
    FEEDING_PROGRAM
    BACK_TO_SCHOOL
    HOUSING_SUPPORT
    EMERGENCY_ASSISTANCE
    SPIRITUAL_DEVELOPMENT
    COMMUNITY_OUTREACH
    OTHER
  }

  enum ProjectStatus {
    DRAFT
    ACTIVE
    COMPLETED
    CANCELLED
  }

  type ProjectImage {
    original_name: String!
    file_path: String!
    file_size: Int!
    mime_type: String!
  }

  type ProjectDocument {
    title: String!
    file_path: String!
    file_type: String!
    uploaded_at: DateTime!
  }

  input ProjectFilters {
    category: ProjectCategory
    status: ProjectStatus
    council_id: ID
    is_featured: Boolean
    search: String
  }

  input CreateProjectInput {
    title: String!
    description: String!
    category: ProjectCategory!
    council_id: ID!
    target_amount: Float!
    start_date: DateTime
    end_date: DateTime
    beneficiaries_count: Int
    is_featured: Boolean
    allow_anonymous_donations: Boolean
  }

  input UpdateProjectInput {
    title: String
    description: String
    category: ProjectCategory
    target_amount: Float
    start_date: DateTime
    end_date: DateTime
    beneficiaries_count: Int
    is_featured: Boolean
    allow_anonymous_donations: Boolean
    status: ProjectStatus
    impact_report: String
  }

  # Donation types
  type Donation {
    id: ID!
    donor: User
    project: Project
    council: Council!
    amount: Float!
    currency: String!
    payment_method: PaymentMethod!
    payment_reference: String!
    gateway_reference: String
    status: DonationStatus!
    is_anonymous: Boolean!
    is_recurring: Boolean!
    recurring_frequency: RecurringFrequency
    donor_name: String
    donor_email: String
    donor_phone: String
    message: String
    payment_metadata: JSON
    receipt_url: String
    payment_date: DateTime
    created_at: DateTime!
  }

  enum PaymentMethod {
    PAYSTACK
    FLUTTERWAVE
    OPAY
    BANK_TRANSFER
  }

  enum DonationStatus {
    PENDING
    SUCCESSFUL
    FAILED
    REFUNDED
  }

  enum RecurringFrequency {
    WEEKLY
    MONTHLY
    QUARTERLY
    YEARLY
  }

  input DonationFilters {
    donor_id: ID
    project_id: ID
    council_id: ID
    status: DonationStatus
    payment_method: PaymentMethod
    is_anonymous: Boolean
    date_from: DateTime
    date_to: DateTime
  }

  type DonationStats {
    total_amount: Float!
    total_count: Int!
    average_amount: Float!
    top_donors: [TopDonor!]!
    monthly_trends: [MonthlyTrend!]!
    payment_method_breakdown: [PaymentMethodStat!]!
  }

  type TopDonor {
    donor_name: String!
    total_amount: Float!
    donation_count: Int!
  }

  type MonthlyTrend {
    month: String!
    amount: Float!
    count: Int!
  }

  type PaymentMethodStat {
    method: PaymentMethod!
    amount: Float!
    count: Int!
    percentage: Float!
  }

  # Event types
  type Event {
    id: ID!
    title: String!
    description: String!
    type: EventType!
    council: Council!
    created_by: User!
    start_datetime: DateTime!
    end_datetime: DateTime!
    location: String!
    latitude: Float
    longitude: Float
    max_participants: Int
    registered_count: Int!
    status: EventStatus!
    requirements: [String!]!
    images: [EventImage!]!
    requires_approval: Boolean!
    instructions: String
    registrations: [EventRegistration!]!
    is_registered: Boolean
    can_register: Boolean
    created_at: DateTime!
  }

  enum EventType {
    FUNDRAISING
    VOLUNTEER_WORK
    SPIRITUAL_ACTIVITY
    TRAINING
    MEETING
    COMMUNITY_OUTREACH
    OTHER
  }

  enum EventStatus {
    DRAFT
    PUBLISHED
    ONGOING
    COMPLETED
    CANCELLED
  }

  type EventImage {
    original_name: String!
    file_path: String!
    file_size: Int!
    mime_type: String!
  }

  type EventRegistration {
    id: ID!
    event: Event!
    user: User!
    status: RegistrationStatus!
    notes: String
    additional_info: JSON
    registered_at: DateTime!
    approved_at: DateTime
    attended_at: DateTime
    hours_logged: Float!
  }

  enum RegistrationStatus {
    REGISTERED
    APPROVED
    ATTENDED
    CANCELLED
  }

  input EventFilters {
    type: EventType
    status: EventStatus
    council_id: ID
    created_by: ID
    date_from: DateTime
    date_to: DateTime
    search: String
  }

  input CreateEventInput {
    title: String!
    description: String!
    type: EventType!
    council_id: ID!
    start_datetime: DateTime!
    end_datetime: DateTime!
    location: String!
    latitude: Float
    longitude: Float
    max_participants: Int
    requirements: [String!]
    requires_approval: Boolean
    instructions: String
  }

  input UpdateEventInput {
    title: String
    description: String
    type: EventType
    start_datetime: DateTime
    end_datetime: DateTime
    location: String
    latitude: Float
    longitude: Float
    max_participants: Int
    requirements: [String!]
    requires_approval: Boolean
    instructions: String
    status: EventStatus
  }

  input UpdateEventRegistrationInput {
    status: RegistrationStatus!
    notes: String
    hours_logged: Float
  }

  # Chat types
  type ChatMessage {
    id: ID!
    sender: User
    council: Council
    channel_type: String!
    channel_id: String!
    message: String!
    message_type: MessageType!
    attachments: [MessageAttachment!]!
    is_pinned: Boolean!
    is_moderated: Boolean!
    moderated_by: User
    moderation_reason: String
    moderated_at: DateTime
    reactions: JSON!
    reply_to: ChatMessage
    is_edited: Boolean!
    edited_at: DateTime
    created_at: DateTime!
  }

  enum MessageType {
    TEXT
    IMAGE
    FILE
    ANNOUNCEMENT
  }

  type MessageAttachment {
    name: String!
    url: String!
    type: String!
    size: Int!
  }

  input SendMessageInput {
    channel_type: String!
    channel_id: String!
    message: String!
    message_type: MessageType
    attachments: [MessageAttachmentInput!]
    reply_to: ID
  }

  input MessageAttachmentInput {
    name: String!
    url: String!
    type: String!
    size: Int!
  }

  type MessageReactionUpdate {
    message_id: ID!
    reactions: JSON!
  }

  type TypingIndicator {
    user_id: ID!
    user_name: String!
    is_typing: Boolean!
  }

  # Prayer Request types
  type PrayerRequest {
    id: ID!
    user: User!
    council: Council
    title: String!
    description: String!
    category: PrayerCategory!
    is_anonymous: Boolean!
    is_urgent: Boolean!
    status: PrayerStatus!
    prayer_count: Int!
    tags: [String!]!
    created_at: DateTime!
  }

  enum PrayerCategory {
    HEALING
    GUIDANCE
    THANKSGIVING
    FAMILY
    COMMUNITY
    SPIRITUAL_GROWTH
    OTHER
  }

  enum PrayerStatus {
    ACTIVE
    ANSWERED
    CLOSED
  }

  input PrayerRequestFilters {
    category: PrayerCategory
    status: PrayerStatus
    is_urgent: Boolean
    council_id: ID
    search: String
  }

  input CreatePrayerRequestInput {
    title: String!
    description: String!
    category: PrayerCategory!
    council_id: ID
    is_anonymous: Boolean
    is_urgent: Boolean
    tags: [String!]
  }

  input UpdatePrayerRequestInput {
    title: String
    description: String
    category: PrayerCategory
    is_urgent: Boolean
    status: PrayerStatus
    tags: [String!]
  }

  # Badge types
  type VolunteerBadge {
    id: ID!
    name: String!
    description: String!
    icon_url: String
    color: String!
    category: BadgeCategory!
    criteria: JSON!
    points_value: Int!
    is_active: Boolean!
    earned_count: Int!
    created_at: DateTime!
  }

  type UserBadge {
    id: ID!
    user: User!
    badge: VolunteerBadge!
    earned_at: DateTime!
    earning_context: JSON
    notes: String
  }

  enum BadgeCategory {
    HOURS_MILESTONE
    EVENT_PARTICIPATION
    LEADERSHIP
    FUNDRAISING
    COMMUNITY_SERVICE
    SPIRITUAL_GROWTH
    SPECIAL_ACHIEVEMENT
  }

  # Financial Document types
  type FinancialDocument {
    id: ID!
    council: Council!
    uploaded_by: User!
    document_type: DocumentType!
    title: String!
    description: String
    file_path: String!
    file_name: String!
    file_type: String!
    file_size: Int!
    amount: Float
    currency: String!
    document_date: DateTime
    project: Project
    donation: Donation
    status: DocumentStatus!
    approved_by: User
    approved_at: DateTime
    approval_notes: String
    metadata: JSON
    created_at: DateTime!
  }

  enum DocumentType {
    RECEIPT
    INVOICE
    BANK_STATEMENT
    EXPENSE_REPORT
    DONATION_RECEIPT
    AUDIT_REPORT
    FINANCIAL_STATEMENT
    OTHER
  }

  enum DocumentStatus {
    PENDING
    APPROVED
    REJECTED
  }

  input FinancialDocumentFilters {
    council_id: ID
    document_type: DocumentType
    status: DocumentStatus
    uploaded_by: ID
    date_from: DateTime
    date_to: DateTime
  }

  # Analytics types
  type DashboardStats {
    total_donations: Float!
    total_projects: Int!
    active_volunteers: Int!
    upcoming_events: Int!
    recent_activities: [RecentActivity!]!
    donation_trends: [DonationTrend!]!
    project_categories: [ProjectCategoryStat!]!
  }

  type RecentActivity {
    id: ID!
    type: String!
    description: String!
    user: User
    timestamp: DateTime!
    metadata: JSON
  }

  type DonationTrend {
    date: String!
    amount: Float!
    count: Int!
  }

  type ProjectCategoryStat {
    category: ProjectCategory!
    count: Int!
    total_amount: Float!
    percentage: Float!
  }

  type ImpactMetrics {
    beneficiaries_reached: Int!
    funds_distributed: Float!
    volunteer_hours: Float!
    projects_completed: Int!
    communities_served: Int!
    impact_stories: [ImpactStory!]!
  }

  type ImpactStory {
    id: ID!
    title: String!
    description: String!
    image_url: String
    project: Project
    created_at: DateTime!
  }

  # Connection types for pagination
  type UserConnection {
    edges: [UserEdge!]!
    pageInfo: PageInfo!
    totalCount: Int!
  }

  type UserEdge {
    node: User!
    cursor: String!
  }

  type CouncilConnection {
    edges: [CouncilEdge!]!
    pageInfo: PageInfo!
    totalCount: Int!
  }

  type CouncilEdge {
    node: Council!
    cursor: String!
  }

  type ProjectConnection {
    edges: [ProjectEdge!]!
    pageInfo: PageInfo!
    totalCount: Int!
  }

  type ProjectEdge {
    node: Project!
    cursor: String!
  }

  type DonationConnection {
    edges: [DonationEdge!]!
    pageInfo: PageInfo!
    totalCount: Int!
  }

  type DonationEdge {
    node: Donation!
    cursor: String!
  }

  type EventConnection {
    edges: [EventEdge!]!
    pageInfo: PageInfo!
    totalCount: Int!
  }

  type EventEdge {
    node: Event!
    cursor: String!
  }

  type ChatMessageConnection {
    edges: [ChatMessageEdge!]!
    pageInfo: PageInfo!
    totalCount: Int!
  }

  type ChatMessageEdge {
    node: ChatMessage!
    cursor: String!
  }

  type PrayerRequestConnection {
    edges: [PrayerRequestEdge!]!
    pageInfo: PageInfo!
    totalCount: Int!
  }

  type PrayerRequestEdge {
    node: PrayerRequest!
    cursor: String!
  }

  type FinancialDocumentConnection {
    edges: [FinancialDocumentEdge!]!
    pageInfo: PageInfo!
    totalCount: Int!
  }

  type FinancialDocumentEdge {
    node: FinancialDocument!
    cursor: String!
  }

  type PageInfo {
    hasNextPage: Boolean!
    hasPreviousPage: Boolean!
    startCursor: String
    endCursor: String
  }

  input PaginationInput {
    first: Int
    after: String
    last: Int
    before: String
  }
`;

module.exports = typeDefs;
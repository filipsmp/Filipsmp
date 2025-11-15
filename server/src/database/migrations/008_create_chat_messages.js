exports.up = function(knex) {
  return knex.schema.createTable('chat_messages', function(table) {
    table.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    table.uuid('sender_id').notNullable();
    table.uuid('council_id').nullable();
    table.enum('channel_type', ['general', 'council_specific', 'project_specific', 'private']).defaultTo('general');
    table.uuid('channel_id').nullable();
    table.text('message').notNullable();
    table.enum('message_type', ['text', 'image', 'file', 'announcement']).defaultTo('text');
    table.json('attachments').defaultTo('[]');
    table.boolean('is_pinned').defaultTo(false);
    table.boolean('is_moderated').defaultTo(false);
    table.uuid('moderated_by').nullable();
    table.text('moderation_reason').nullable();
    table.timestamp('moderated_at').nullable();
    table.json('reactions').defaultTo('{}');
    table.uuid('reply_to').nullable();
    table.boolean('is_edited').defaultTo(false);
    table.timestamp('edited_at').nullable();
    table.timestamps(true, true);
    
    // Foreign key constraints
    table.foreign('sender_id').references('id').inTable('users').onDelete('CASCADE');
    table.foreign('council_id').references('id').inTable('councils').onDelete('SET NULL');
    table.foreign('moderated_by').references('id').inTable('users').onDelete('SET NULL');
    table.foreign('reply_to').references('id').inTable('chat_messages').onDelete('SET NULL');
    
    // Indexes
    table.index(['sender_id']);
    table.index(['council_id']);
    table.index(['channel_type']);
    table.index(['channel_id']);
    table.index(['created_at']);
    table.index(['is_pinned']);
  });
};

exports.down = function(knex) {
  return knex.schema.dropTable('chat_messages');
};
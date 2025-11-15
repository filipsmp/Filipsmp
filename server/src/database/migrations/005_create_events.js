exports.up = function(knex) {
  return knex.schema.createTable('events', function(table) {
    table.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    table.string('title').notNullable();
    table.text('description').notNullable();
    table.enum('type', [
      'fundraising',
      'volunteer_work',
      'spiritual_activity',
      'training',
      'meeting',
      'community_outreach',
      'other'
    ]).notNullable();
    table.uuid('council_id').notNullable();
    table.uuid('created_by').notNullable();
    table.timestamp('start_datetime').notNullable();
    table.timestamp('end_datetime').notNullable();
    table.string('location').notNullable();
    table.decimal('latitude', 10, 8).nullable();
    table.decimal('longitude', 11, 8).nullable();
    table.integer('max_participants').nullable();
    table.integer('registered_count').defaultTo(0);
    table.enum('status', ['draft', 'published', 'ongoing', 'completed', 'cancelled']).defaultTo('draft');
    table.json('requirements').defaultTo('[]');
    table.json('images').defaultTo('[]');
    table.boolean('requires_approval').defaultTo(false);
    table.text('instructions').nullable();
    table.timestamps(true, true);
    
    // Foreign key constraints
    table.foreign('council_id').references('id').inTable('councils').onDelete('CASCADE');
    table.foreign('created_by').references('id').inTable('users').onDelete('CASCADE');
    
    // Indexes
    table.index(['council_id']);
    table.index(['type']);
    table.index(['status']);
    table.index(['start_datetime']);
    table.index(['created_at']);
  });
};

exports.down = function(knex) {
  return knex.schema.dropTable('events');
};
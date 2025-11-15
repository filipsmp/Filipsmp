exports.up = function(knex) {
  return knex.schema.createTable('event_registrations', function(table) {
    table.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    table.uuid('event_id').notNullable();
    table.uuid('user_id').notNullable();
    table.enum('status', ['registered', 'approved', 'attended', 'cancelled']).defaultTo('registered');
    table.text('notes').nullable();
    table.json('additional_info').defaultTo('{}');
    table.timestamp('registered_at').defaultTo(knex.fn.now());
    table.timestamp('approved_at').nullable();
    table.timestamp('attended_at').nullable();
    table.decimal('hours_logged', 5, 2).defaultTo(0);
    table.timestamps(true, true);
    
    // Foreign key constraints
    table.foreign('event_id').references('id').inTable('events').onDelete('CASCADE');
    table.foreign('user_id').references('id').inTable('users').onDelete('CASCADE');
    
    // Unique constraint
    table.unique(['event_id', 'user_id']);
    
    // Indexes
    table.index(['event_id']);
    table.index(['user_id']);
    table.index(['status']);
    table.index(['registered_at']);
  });
};

exports.down = function(knex) {
  return knex.schema.dropTable('event_registrations');
};
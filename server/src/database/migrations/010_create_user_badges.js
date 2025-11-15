exports.up = function(knex) {
  return knex.schema.createTable('user_badges', function(table) {
    table.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    table.uuid('user_id').notNullable();
    table.uuid('badge_id').notNullable();
    table.timestamp('earned_at').defaultTo(knex.fn.now());
    table.json('earning_context').defaultTo('{}');
    table.text('notes').nullable();
    table.timestamps(true, true);
    
    // Foreign key constraints
    table.foreign('user_id').references('id').inTable('users').onDelete('CASCADE');
    table.foreign('badge_id').references('id').inTable('volunteer_badges').onDelete('CASCADE');
    
    // Unique constraint
    table.unique(['user_id', 'badge_id']);
    
    // Indexes
    table.index(['user_id']);
    table.index(['badge_id']);
    table.index(['earned_at']);
  });
};

exports.down = function(knex) {
  return knex.schema.dropTable('user_badges');
};
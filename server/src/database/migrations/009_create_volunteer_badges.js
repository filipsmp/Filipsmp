exports.up = function(knex) {
  return knex.schema.createTable('volunteer_badges', function(table) {
    table.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    table.string('name').notNullable();
    table.text('description').notNullable();
    table.string('icon_url').nullable();
    table.string('color').defaultTo('#007bff');
    table.enum('category', [
      'hours_milestone',
      'event_participation',
      'leadership',
      'fundraising',
      'community_service',
      'spiritual_growth',
      'special_achievement'
    ]).notNullable();
    table.json('criteria').notNullable();
    table.integer('points_value').defaultTo(0);
    table.boolean('is_active').defaultTo(true);
    table.timestamps(true, true);
    
    // Indexes
    table.index(['category']);
    table.index(['is_active']);
  });
};

exports.down = function(knex) {
  return knex.schema.dropTable('volunteer_badges');
};
exports.up = function(knex) {
  return knex.schema.createTable('prayer_requests', function(table) {
    table.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    table.uuid('user_id').notNullable();
    table.uuid('council_id').nullable();
    table.string('title').notNullable();
    table.text('description').notNullable();
    table.enum('category', [
      'healing',
      'guidance',
      'thanksgiving',
      'family',
      'community',
      'spiritual_growth',
      'other'
    ]).notNullable();
    table.boolean('is_anonymous').defaultTo(false);
    table.boolean('is_urgent').defaultTo(false);
    table.enum('status', ['active', 'answered', 'closed']).defaultTo('active');
    table.integer('prayer_count').defaultTo(0);
    table.json('tags').defaultTo('[]');
    table.timestamps(true, true);
    
    // Foreign key constraints
    table.foreign('user_id').references('id').inTable('users').onDelete('CASCADE');
    table.foreign('council_id').references('id').inTable('councils').onDelete('SET NULL');
    
    // Indexes
    table.index(['user_id']);
    table.index(['council_id']);
    table.index(['category']);
    table.index(['status']);
    table.index(['is_urgent']);
    table.index(['created_at']);
  });
};

exports.down = function(knex) {
  return knex.schema.dropTable('prayer_requests');
};
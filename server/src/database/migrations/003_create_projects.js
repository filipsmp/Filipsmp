exports.up = function(knex) {
  return knex.schema.createTable('projects', function(table) {
    table.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    table.string('title').notNullable();
    table.text('description').notNullable();
    table.enum('category', [
      'flood_relief',
      'medical_aid', 
      'feeding_program',
      'back_to_school',
      'housing_support',
      'emergency_assistance',
      'spiritual_development',
      'community_outreach',
      'other'
    ]).notNullable();
    table.uuid('council_id').notNullable();
    table.uuid('created_by').notNullable();
    table.decimal('target_amount', 15, 2).defaultTo(0);
    table.decimal('raised_amount', 15, 2).defaultTo(0);
    table.enum('status', ['draft', 'active', 'completed', 'cancelled']).defaultTo('draft');
    table.date('start_date').nullable();
    table.date('end_date').nullable();
    table.json('beneficiaries_data').defaultTo('{}');
    table.integer('beneficiaries_count').defaultTo(0);
    table.json('images').defaultTo('[]');
    table.json('documents').defaultTo('[]');
    table.boolean('is_featured').defaultTo(false);
    table.boolean('allow_anonymous_donations').defaultTo(true);
    table.text('impact_report').nullable();
    table.timestamps(true, true);
    
    // Foreign key constraints
    table.foreign('council_id').references('id').inTable('councils').onDelete('CASCADE');
    table.foreign('created_by').references('id').inTable('users').onDelete('CASCADE');
    
    // Indexes
    table.index(['council_id']);
    table.index(['status']);
    table.index(['category']);
    table.index(['is_featured']);
    table.index(['created_at']);
  });
};

exports.down = function(knex) {
  return knex.schema.dropTable('projects');
};
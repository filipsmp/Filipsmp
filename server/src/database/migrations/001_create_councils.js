exports.up = function(knex) {
  return knex.schema.createTable('councils', function(table) {
    table.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    table.string('name').notNullable();
    table.enum('type', ['lagos_central', 'particular', 'conference']).notNullable();
    table.uuid('parent_id').nullable();
    table.string('state').notNullable();
    table.text('address').notNullable();
    table.string('phone').nullable();
    table.string('email').nullable();
    table.json('bank_accounts').defaultTo('[]');
    table.boolean('is_verified').defaultTo(false);
    table.boolean('is_active').defaultTo(true);
    table.json('officers').defaultTo('[]');
    table.text('description').nullable();
    table.decimal('latitude', 10, 8).nullable();
    table.decimal('longitude', 11, 8).nullable();
    table.timestamps(true, true);
    
    // Foreign key constraint
    table.foreign('parent_id').references('id').inTable('councils').onDelete('SET NULL');
    
    // Indexes
    table.index(['type']);
    table.index(['parent_id']);
    table.index(['is_active']);
    table.index(['is_verified']);
  });
};

exports.down = function(knex) {
  return knex.schema.dropTable('councils');
};
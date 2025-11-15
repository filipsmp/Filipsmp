exports.up = function(knex) {
  return knex.schema.createTable('donations', function(table) {
    table.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    table.uuid('donor_id').nullable();
    table.uuid('project_id').nullable();
    table.uuid('council_id').notNullable();
    table.decimal('amount', 15, 2).notNullable();
    table.string('currency', 3).defaultTo('NGN');
    table.enum('payment_method', ['paystack', 'flutterwave', 'opay', 'bank_transfer']).notNullable();
    table.string('payment_reference').unique().notNullable();
    table.string('gateway_reference').nullable();
    table.enum('status', ['pending', 'successful', 'failed', 'refunded']).defaultTo('pending');
    table.boolean('is_anonymous').defaultTo(false);
    table.boolean('is_recurring').defaultTo(false);
    table.enum('recurring_frequency', ['weekly', 'monthly', 'quarterly', 'yearly']).nullable();
    table.string('donor_name').nullable();
    table.string('donor_email').nullable();
    table.string('donor_phone').nullable();
    table.text('message').nullable();
    table.json('payment_metadata').defaultTo('{}');
    table.string('receipt_url').nullable();
    table.timestamp('payment_date').nullable();
    table.timestamps(true, true);
    
    // Foreign key constraints
    table.foreign('donor_id').references('id').inTable('users').onDelete('SET NULL');
    table.foreign('project_id').references('id').inTable('projects').onDelete('SET NULL');
    table.foreign('council_id').references('id').inTable('councils').onDelete('CASCADE');
    
    // Indexes
    table.index(['donor_id']);
    table.index(['project_id']);
    table.index(['council_id']);
    table.index(['status']);
    table.index(['payment_reference']);
    table.index(['payment_date']);
    table.index(['created_at']);
  });
};

exports.down = function(knex) {
  return knex.schema.dropTable('donations');
};
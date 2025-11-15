exports.up = function(knex) {
  return knex.schema.createTable('financial_documents', function(table) {
    table.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    table.uuid('council_id').notNullable();
    table.uuid('uploaded_by').notNullable();
    table.enum('document_type', [
      'receipt',
      'invoice', 
      'bank_statement',
      'expense_report',
      'donation_receipt',
      'audit_report',
      'financial_statement',
      'other'
    ]).notNullable();
    table.string('title').notNullable();
    table.text('description').nullable();
    table.string('file_path').notNullable();
    table.string('file_name').notNullable();
    table.string('file_type').notNullable();
    table.integer('file_size').notNullable();
    table.decimal('amount', 15, 2).nullable();
    table.string('currency', 3).defaultTo('NGN');
    table.date('document_date').nullable();
    table.uuid('project_id').nullable();
    table.uuid('donation_id').nullable();
    table.enum('status', ['pending', 'approved', 'rejected']).defaultTo('pending');
    table.uuid('approved_by').nullable();
    table.timestamp('approved_at').nullable();
    table.text('approval_notes').nullable();
    table.json('metadata').defaultTo('{}');
    table.timestamps(true, true);
    
    // Foreign key constraints
    table.foreign('council_id').references('id').inTable('councils').onDelete('CASCADE');
    table.foreign('uploaded_by').references('id').inTable('users').onDelete('CASCADE');
    table.foreign('project_id').references('id').inTable('projects').onDelete('SET NULL');
    table.foreign('donation_id').references('id').inTable('donations').onDelete('SET NULL');
    table.foreign('approved_by').references('id').inTable('users').onDelete('SET NULL');
    
    // Indexes
    table.index(['council_id']);
    table.index(['document_type']);
    table.index(['status']);
    table.index(['document_date']);
    table.index(['created_at']);
  });
};

exports.down = function(knex) {
  return knex.schema.dropTable('financial_documents');
};
exports.up = function(knex) {
  return knex.schema.createTable('users', function(table) {
    table.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    table.string('full_name').notNullable();
    table.string('email').unique().notNullable();
    table.string('phone').nullable();
    table.string('password_hash').notNullable();
    table.enum('role', [
      'lagos_central_admin',
      'particular_council_admin', 
      'conference_president',
      'conference_treasurer',
      'conference_secretary',
      'conference_member',
      'volunteer',
      'donor',
      'auditor'
    ]).notNullable();
    table.uuid('council_id').nullable();
    table.boolean('is_verified').defaultTo(false);
    table.boolean('is_active').defaultTo(true);
    table.string('verification_token').nullable();
    table.timestamp('email_verified_at').nullable();
    table.string('reset_password_token').nullable();
    table.timestamp('reset_password_expires').nullable();
    table.string('two_factor_secret').nullable();
    table.boolean('two_factor_enabled').defaultTo(false);
    table.json('profile_data').defaultTo('{}');
    table.timestamp('last_login_at').nullable();
    table.string('last_login_ip').nullable();
    table.timestamps(true, true);
    
    // Foreign key constraint
    table.foreign('council_id').references('id').inTable('councils').onDelete('SET NULL');
    
    // Indexes
    table.index(['email']);
    table.index(['role']);
    table.index(['council_id']);
    table.index(['is_active']);
    table.index(['is_verified']);
  });
};

exports.down = function(knex) {
  return knex.schema.dropTable('users');
};
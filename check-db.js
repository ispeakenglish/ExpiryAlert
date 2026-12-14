const path = require('path');

require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const { run } = require('./db');

const tables = [
  'USERS',
  'PRODUCTS',
  'WARRANTIES',
  'REMINDERS',
  'USER_FILES',
  'EMAIL_NOTIFICATION_LOG'
];

async function checkDatabase() {
  const tableResult = await run(
    'SELECT table_name FROM user_tables ORDER BY table_name'
  );

  console.log('Connected to Oracle using the project .env settings.');
  console.log('\nTables in this schema:');

  for (const row of tableResult.rows) {
    console.log(`- ${row.TABLE_NAME}`);
  }

  console.log('\nRow counts:');

  for (const table of tables) {
    try {
      const result = await run(`SELECT COUNT(*) AS TOTAL FROM ${table}`);
      console.log(`${table}: ${result.rows[0].TOTAL}`);
    } catch (error) {
      const code = error.errorNum
        ? `ORA-${String(error.errorNum).padStart(5, '0')}`
        : 'database error';
      console.log(`${table}: could not read (${code})`);
    }
  }
}

checkDatabase().catch(error => {
  const code = error.errorNum
    ? `ORA-${String(error.errorNum).padStart(5, '0')}`
    : error.code || 'database error';
  console.error(`Could not connect to Oracle (${code}).`);
  console.error('Check ORACLE_USER, ORACLE_PASSWORD, and ORACLE_CONNECT_STRING in .env.');
  process.exitCode = 1;
});

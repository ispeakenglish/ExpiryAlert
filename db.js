const oracledb = require('oracledb');

// DATABASE CONNECTION: credentials come from .env, never from a registration form.
// Read the connection details from .env. Oracle's Thin mode needs no client install.
const databaseConfig = {
  user: process.env.ORACLE_USER,
  password: process.env.ORACLE_PASSWORD,
  connectString: process.env.ORACLE_CONNECT_STRING || '127.0.0.1:1521/FREEPDB1'
};

async function getConnection() {
  if (!databaseConfig.user || !databaseConfig.password) {
    throw new Error('Set ORACLE_USER and ORACLE_PASSWORD in your .env file.');
  }
  return oracledb.getConnection(databaseConfig);
}

async function run(sql, binds = {}, options = {}) {
  // Shared query helper: bind values separately (parameterized SQL) and always close.
  const connection = await getConnection();
  try {
    return await connection.execute(sql, binds, {
      outFormat: oracledb.OUT_FORMAT_OBJECT,
      autoCommit: true,
      ...options
    });
  } finally {
    await connection.close();
  }
}

module.exports = { getConnection, run, oracledb };

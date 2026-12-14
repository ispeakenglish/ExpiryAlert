// BACKEND ENTRY POINT: Express runs here and serves the browser files plus the /api routes.
require('dotenv').config();
const express = require('express');
const session = require('express-session');
const bcrypt = require('bcryptjs');
const multer = require('multer');
const axios = require('axios');
const FormData = require('form-data');
const fs = require('fs');
const path = require('path');
const { run } = require('./database/db');

const app = express();
const port = Number(process.env.PORT) || 3000;
// Middleware parses form/JSON requests, maintains login sessions, and serves public/ files.
// Uploaded documents are stored on this computer; Oracle stores their names and paths.
const uploadDirectory = path.join(__dirname, 'uploads');
fs.mkdirSync(uploadDirectory, { recursive: true });
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(session({
  secret: process.env.SESSION_SECRET || 'change-this-session-secret',
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'lax', secure: false, maxAge: 8 * 60 * 60 * 1000 }
}));
app.use(express.static(path.join(__dirname, 'public')));

const localUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, done) => done(null, uploadDirectory),
    filename: (_req, file, done) => done(null, `${Date.now()}-${Math.random().toString(16).slice(2)}${path.extname(file.originalname).toLowerCase()}`)
  }),
  limits: { fileSize: 10 * 1024 * 1024 }
});
const memoryUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });
const previewMimeTypes = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif']);
const previewMimeByExtension = {
  '.pdf': 'application/pdf',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif'
};

function getPreviewMimeType(mimeType, fileName) {
  const normalizedMimeType = String(mimeType || '').toLowerCase();
  if (previewMimeTypes.has(normalizedMimeType)) return normalizedMimeType;
  return previewMimeByExtension[path.extname(String(fileName || '')).toLowerCase()] || null;
}

// Middleware: protect private API routes by checking the login session first.
function requireLogin(req, res, next) {
  if (!req.session.userId) return res.status(401).json({ error: 'Please log in first.' });
  next();
}

function getOracleErrorHelp(error) {
  const oracleNumber = error.errorNum || Number((error.message || '').match(/ORA-(\d+)/)?.[1]);

  if (oracleNumber === 1017) {
    return 'Oracle rejected the database login (ORA-01017). Check ORACLE_USER and ORACLE_PASSWORD in .env. Use the EXPIRYALERT database password, not the password from the registration form. Save .env and restart the server.';
  }

  if (oracleNumber === 942) {
    return 'Oracle cannot find a required table (ORA-00942). Check that the app connects as EXPIRYALERT and that the USERS table exists. Run database/schema.sql only when setting up a new, empty schema.';
  }

  if (oracleNumber === 904) {
    return 'An Oracle column name does not match the existing database (ORA-00904). In SQL*Plus, check the table with DESC USERS and compare it with database/schema.sql.';
  }

  if (oracleNumber === 28000) {
    return 'The Oracle EXPIRYALERT account is locked (ORA-28000). Ask your Oracle administrator to unlock that database account.';
  }

  if (oracleNumber === 1031) {
    return 'The Oracle account does not have permission for this operation (ORA-01031). Check the grants for EXPIRYALERT.';
  }

  if ([12170, 12241, 12514, 12541, 12543, 12560].includes(oracleNumber)) {
    return `Oracle service or listener is not reachable (ORA-${String(oracleNumber).padStart(5, '0')}). Check that OracleServiceFREE and the Oracle listener are running, then verify ORACLE_CONNECT_STRING in .env.`;
  }

  if (error.code === 'ECONNREFUSED' || error.code === 'NJS-503') {
    return 'Node.js cannot reach the Oracle listener. Start Oracle Database and its listener, then check ORACLE_CONNECT_STRING in .env.';
  }

  if (oracleNumber) {
    return `Oracle returned ORA-${String(oracleNumber).padStart(5, '0')}. Check the server terminal for details and compare the existing table with database/schema.sql.`;
  }

  return '';
}

function getBrevoErrorHelp(error) {
  const responseStatus = error.response?.status;
  const responseUrl = error.config?.url || '';
  const responseMessage = String(error.response?.data?.message || error.response?.data?.error || '');

  if (!responseUrl.includes('api.brevo.com')) {
    return '';
  }

  if (/unrecognised ip|unrecognized ip|unauthorized ip/i.test(responseMessage)) {
    return 'Brevo blocked this server’s current IP address. Add the app server’s outbound IP in Brevo Settings > Security > Authorized IPs, then try again.';
  }

  if (responseStatus === 401) {
    return 'Brevo rejected the API key (HTTP 401). Check BREVO_API_KEY in your private .env file and restart the server.';
  }

  if (responseStatus === 400 || responseStatus === 403) {
    return `Brevo rejected the email request (HTTP ${responseStatus}). Check that MAIL_FROM is a verified Brevo sender and that transactional email is enabled in your Brevo account.`;
  }

  if (responseStatus === 429) {
    return 'Brevo is temporarily rate-limiting email requests (HTTP 429). Wait and try again later.';
  }

  if (responseStatus) {
    return `Brevo could not send the email (HTTP ${responseStatus}). Check the sender configuration and Brevo transactional email logs.`;
  }

  return '';
}

// Convert technical database/provider errors into useful messages for the browser.
function handleError(res, error, action = 'The request could not be completed.') {
  const status = error.status || 500;
  const oracleHelp = getOracleErrorHelp(error);
  const brevoHelp = getBrevoErrorHelp(error);
  const errorCode = error.errorNum
    ? `ORA-${String(error.errorNum).padStart(5, '0')}`
    : (error.code || 'SERVER_ERROR');

  // The terminal gets the technical details; the browser gets a clear next step.
  console.error(`${action} [${errorCode}] ${error.message}`);

  const userMessage = oracleHelp || brevoHelp || (
    status === 500
      ? `${action} Check the server terminal for the exact error (${errorCode}).`
      : error.message
  );

  res.status(status).json({ error: userMessage });
}

function dateBind(value) {
  return value ? new Date(`${value}T00:00:00`) : null;
}

// Create reminder rows for 30, 7, 1, and 0 days before an expiry/warranty date.
async function addDateReminders(userId, productId, expiryDate, type) {
  if (!expiryDate) return;
  for (const daysBefore of [30, 7, 1, 0]) {
    const reminderDate = new Date(`${expiryDate}T00:00:00`);
    reminderDate.setDate(reminderDate.getDate() - daysBefore);
    await run(
      `INSERT INTO REMINDERS (USER_ID, PRODUCT_ID, REMINDER_TYPE, REMINDER_DATE, IS_READ)
       VALUES (:userId, :productId, :type, :reminderDate, 0)`,
      { userId, productId, type, reminderDate }
    );
  }
}

// HEALTH CHECK: confirms the server can run a small query against Oracle.
app.get('/api/health', async (_req, res) => {
  try {
    await run('SELECT 1 AS OK FROM DUAL');
    res.json({ status: 'ok', database: 'connected' });
  } catch (error) { handleError(res, error, 'Oracle connection failed.'); }
});

// AUTH - CREATE: hash the password before saving the new account in USERS.
app.post('/api/register', async (req, res) => {
  try {
    const { fullName, email, password } = req.body;
    if (!fullName || !email || !password || password.length < 8) {
      return res.status(400).json({ error: 'Name, email, and a password of at least 8 characters are required.' });
    }
    const passwordHash = await bcrypt.hash(password, 10);
    const result = await run(
      `INSERT INTO USERS (FULL_NAME, EMAIL, PASSWORD_HASH) VALUES (:fullName, :email, :passwordHash)
       RETURNING USER_ID INTO :userId`,
      { fullName: fullName.trim(), email: email.trim().toLowerCase(), passwordHash,
        userId: { dir: require('oracledb').BIND_OUT, type: require('oracledb').NUMBER } }
    );
    req.session.userId = result.outBinds.userId[0];
    req.session.fullName = fullName.trim();
    res.status(201).json({ message: 'Account created.', user: { fullName: req.session.fullName } });
  } catch (error) {
    if (error.errorNum === 1) return res.status(409).json({ error: 'That email is already registered.' });
    handleError(res, error, 'Registration failed.');
  }
});

// AUTH - READ/VERIFY: find the account and compare the submitted password to its hash.
app.post('/api/login', async (req, res) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const result = await run('SELECT USER_ID, FULL_NAME, PASSWORD_HASH FROM USERS WHERE EMAIL = :email', { email });
    const user = result.rows[0];
    if (!user || !(await bcrypt.compare(String(req.body.password || ''), user.PASSWORD_HASH))) {
      return res.status(401).json({ error: 'Email or password is incorrect.' });
    }
    req.session.userId = user.USER_ID;
    req.session.fullName = user.FULL_NAME;
    res.json({ message: 'Logged in.', user: { fullName: user.FULL_NAME } });
  } catch (error) { handleError(res, error, 'Login failed.'); }
});

app.post('/api/logout', (req, res) => req.session.destroy(() => res.json({ message: 'Logged out.' })));
app.get('/api/me', requireLogin, async (req, res) => {
  try {
    const result = await run('SELECT FULL_NAME, EMAIL, CREATED_AT FROM USERS WHERE USER_ID = :userId', { userId: req.session.userId });
    res.json({ user: result.rows[0] });
  } catch (error) { handleError(res, error, 'Could not load account.'); }
});

// PRODUCTS - READ: return only this logged-in user's products, with optional filters.
app.get('/api/products', requireLogin, async (req, res) => {
  try {
    const search = `%${String(req.query.search || '').trim().toLowerCase()}%`;
    const category = String(req.query.category || '').trim();
    const result = await run(
      `SELECT P.PRODUCT_ID, P.PRODUCT_NAME, P.CATEGORY, P.PURCHASE_DATE, P.EXPIRY_DATE,
              P.QUANTITY, P.DESCRIPTION, W.WARRANTY_START, W.WARRANTY_END
       FROM PRODUCTS P LEFT JOIN WARRANTIES W ON W.PRODUCT_ID = P.PRODUCT_ID
       WHERE P.USER_ID = :userId
         AND (LOWER(P.PRODUCT_NAME) LIKE :search OR LOWER(NVL(P.CATEGORY, '')) LIKE :search)
         AND (:category IS NULL OR P.CATEGORY = :category)
       ORDER BY P.EXPIRY_DATE NULLS LAST, P.PRODUCT_NAME`,
      { userId: req.session.userId, search, category: category || null }
    );
    res.json({ products: result.rows });
  } catch (error) { handleError(res, error, 'Could not load products.'); }
});

// PRODUCTS - CREATE: insert a product, optional warranty, then generate reminders.
app.post('/api/products', requireLogin, async (req, res) => {
  try {
    const { productName, category, purchaseDate, expiryDate, quantity, description, warrantyStart, warrantyEnd } = req.body;
    if (!productName || !String(productName).trim()) return res.status(400).json({ error: 'Product name is required.' });
    const result = await run(
      `INSERT INTO PRODUCTS (USER_ID, PRODUCT_NAME, CATEGORY, PURCHASE_DATE, EXPIRY_DATE, QUANTITY, DESCRIPTION)
       VALUES (:userId, :productName, :category, :purchaseDate, :expiryDate, :quantity, :description)
       RETURNING PRODUCT_ID INTO :productId`,
      { userId: req.session.userId, productName: String(productName).trim(), category: category || null,
        purchaseDate: dateBind(purchaseDate), expiryDate: dateBind(expiryDate), quantity: Number(quantity) || 1,
        description: description || null, productId: { dir: require('oracledb').BIND_OUT, type: require('oracledb').NUMBER } }
    );
    const productId = result.outBinds.productId[0];
    if (warrantyStart || warrantyEnd) {
      await run(`INSERT INTO WARRANTIES (PRODUCT_ID, WARRANTY_START, WARRANTY_END) VALUES (:productId, :startDate, :endDate)`,
        { productId, startDate: dateBind(warrantyStart), endDate: dateBind(warrantyEnd) });
    }
    await addDateReminders(req.session.userId, productId, expiryDate, 'EXPIRY');
    await addDateReminders(req.session.userId, productId, warrantyEnd, 'WARRANTY');
    res.status(201).json({ message: 'Product saved.', productId });
  } catch (error) { handleError(res, error, 'Could not save product.'); }
});

// PRODUCTS - UPDATE: edit a user's product and refresh its warranty/reminder records.
app.put('/api/products/:id', requireLogin, async (req, res) => {
  try {
    const { productName, category, purchaseDate, expiryDate, quantity, description, warrantyStart, warrantyEnd } = req.body;
    const result = await run(
      `UPDATE PRODUCTS SET PRODUCT_NAME=:productName, CATEGORY=:category, PURCHASE_DATE=:purchaseDate,
       EXPIRY_DATE=:expiryDate, QUANTITY=:quantity, DESCRIPTION=:description
       WHERE PRODUCT_ID=:productId AND USER_ID=:userId`,
      { productName: String(productName || '').trim(), category: category || null, purchaseDate: dateBind(purchaseDate),
        expiryDate: dateBind(expiryDate), quantity: Number(quantity) || 1, description: description || null,
        productId: Number(req.params.id), userId: req.session.userId }
    );
    if (!result.rowsAffected) return res.status(404).json({ error: 'Product not found.' });
    const existing = await run('SELECT WARRANTY_ID FROM WARRANTIES WHERE PRODUCT_ID=:productId', { productId: Number(req.params.id) });
    if (existing.rows.length) {
      await run('UPDATE WARRANTIES SET WARRANTY_START=:startDate, WARRANTY_END=:endDate WHERE PRODUCT_ID=:productId',
        { startDate: dateBind(warrantyStart), endDate: dateBind(warrantyEnd), productId: Number(req.params.id) });
    } else if (warrantyStart || warrantyEnd) {
      await run('INSERT INTO WARRANTIES (PRODUCT_ID, WARRANTY_START, WARRANTY_END) VALUES (:productId, :startDate, :endDate)',
        { productId: Number(req.params.id), startDate: dateBind(warrantyStart), endDate: dateBind(warrantyEnd) });
    }
    await run('DELETE FROM REMINDERS WHERE PRODUCT_ID=:productId AND USER_ID=:userId', { productId: Number(req.params.id), userId: req.session.userId });
    await addDateReminders(req.session.userId, Number(req.params.id), expiryDate, 'EXPIRY');
    await addDateReminders(req.session.userId, Number(req.params.id), warrantyEnd, 'WARRANTY');
    res.json({ message: 'Product updated.' });
  } catch (error) { handleError(res, error, 'Could not update product.'); }
});

// PRODUCTS - DELETE: remove a user's product and its related rows from Oracle.
app.delete('/api/products/:id', requireLogin, async (req, res) => {
  try {
    const productId = Number(req.params.id);

    if (!Number.isInteger(productId) || productId < 1) {
      return res.status(400).json({ error: 'Product ID must be a positive number.' });
    }

    // Check ownership first so one user cannot delete another user's records.
    const product = await run(
      'SELECT PRODUCT_ID FROM PRODUCTS WHERE PRODUCT_ID=:productId AND USER_ID=:userId',
      { productId, userId: req.session.userId }
    );

    if (!product.rows.length) {
      return res.status(404).json({ error: 'Product not found.' });
    }

    // The existing Oracle foreign keys do not cascade from PRODUCTS.
    // Remove child rows first so the final product delete succeeds.
    await run(
      'DELETE FROM REMINDERS WHERE PRODUCT_ID=:productId AND USER_ID=:userId',
      { productId, userId: req.session.userId }
    );
    await run(
      'DELETE FROM EMAIL_NOTIFICATION_LOG WHERE PRODUCT_ID=:productId AND USER_ID=:userId',
      { productId, userId: req.session.userId }
    );
    await run(
      'DELETE FROM WARRANTIES WHERE PRODUCT_ID=:productId',
      { productId }
    );

    const result = await run(
      'DELETE FROM PRODUCTS WHERE PRODUCT_ID=:productId AND USER_ID=:userId',
      { productId, userId: req.session.userId }
    );

    if (!result.rowsAffected) return res.status(404).json({ error: 'Product not found.' });
    res.json({ message: 'Product deleted.' });
  } catch (error) { handleError(res, error, 'Could not delete product.'); }
});

// DASHBOARD: calculate expiry counts and load reminders for the signed-in user.
app.get('/api/dashboard', requireLogin, async (req, res) => {
  try {
    const result = await run(
      `SELECT COUNT(*) AS TOTAL,
       SUM(CASE WHEN EXPIRY_DATE >= TRUNC(SYSDATE) AND EXPIRY_DATE < TRUNC(SYSDATE)+31 THEN 1 ELSE 0 END) AS EXPIRING,
       SUM(CASE WHEN EXPIRY_DATE < TRUNC(SYSDATE) THEN 1 ELSE 0 END) AS EXPIRED
       FROM PRODUCTS WHERE USER_ID=:userId`, { userId: req.session.userId });
    const reminders = await run(
      `SELECT R.REMINDER_ID, R.REMINDER_TYPE, R.REMINDER_DATE, R.IS_READ, P.PRODUCT_NAME
       FROM REMINDERS R JOIN PRODUCTS P ON P.PRODUCT_ID=R.PRODUCT_ID
       WHERE R.USER_ID=:userId AND R.REMINDER_DATE <= TRUNC(SYSDATE)+30
       ORDER BY R.REMINDER_DATE`, { userId: req.session.userId });
    res.json({ summary: result.rows[0], reminders: reminders.rows });
  } catch (error) { handleError(res, error, 'Could not load dashboard.'); }
});

app.put('/api/reminders/:id/read', requireLogin, async (req, res) => {
  try {
    const result = await run('UPDATE REMINDERS SET IS_READ=1 WHERE REMINDER_ID=:id AND USER_ID=:userId',
      { id: Number(req.params.id), userId: req.session.userId });
    res.json({ updated: result.rowsAffected > 0 });
  } catch (error) { handleError(res, error, 'Could not update reminder.'); }
});

// FILE HANDLING - UPLOAD: Multer saves the file locally; Oracle stores its metadata/path.
app.post('/api/files/upload', requireLogin, localUpload.single('document'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Choose a file to upload.' });
    const result = await run(
      `INSERT INTO USER_FILES (USER_ID, ORIGINAL_NAME, STORED_NAME, MIME_TYPE, FILE_SIZE, FILE_PATH)
       VALUES (:userId, :originalName, :storedName, :mimeType, :fileSize, :filePath)
       RETURNING FILE_ID INTO :fileId`,
      { userId: req.session.userId, originalName: path.basename(req.file.originalname).slice(0, 255),
        storedName: req.file.filename, mimeType: getPreviewMimeType(req.file.mimetype, req.file.originalname) || req.file.mimetype,
        fileSize: req.file.size, filePath: req.file.path,
        fileId: { dir: require('oracledb').BIND_OUT, type: require('oracledb').NUMBER } }
    );
    res.status(201).json({ message: 'File saved on this computer.', fileId: result.outBinds.fileId[0] });
  } catch (error) { if (req.file) fs.unlink(req.file.path, () => {}); handleError(res, error, 'File upload failed.'); }
});

// FILE HANDLING - READ: list this user's saved document metadata from Oracle.
app.get('/api/files', requireLogin, async (req, res) => {
  try {
    const result = await run('SELECT FILE_ID, ORIGINAL_NAME, MIME_TYPE, FILE_SIZE, CREATED_AT FROM USER_FILES WHERE USER_ID=:userId ORDER BY CREATED_AT DESC',
      { userId: req.session.userId });
    res.json({ files: result.rows });
  } catch (error) { handleError(res, error, 'Could not list files.'); }
});

app.get('/api/files/:id/download', requireLogin, async (req, res) => {
  try {
    const result = await run('SELECT ORIGINAL_NAME, MIME_TYPE, FILE_PATH FROM USER_FILES WHERE FILE_ID=:id AND USER_ID=:userId',
      { id: Number(req.params.id), userId: req.session.userId });
    const file = result.rows[0];
    if (!file) return res.status(404).json({ error: 'File not found.' });
    if (!fs.existsSync(file.FILE_PATH)) {
      return res.status(404).json({ error: 'This saved file is missing from server storage. Please upload it again.' });
    }
    res.download(file.FILE_PATH, file.ORIGINAL_NAME);
  } catch (error) { handleError(res, error, 'Could not download file.'); }
});

app.get('/api/files/:id/view', requireLogin, async (req, res) => {
  try {
    const result = await run('SELECT ORIGINAL_NAME, MIME_TYPE, FILE_PATH FROM USER_FILES WHERE FILE_ID=:id AND USER_ID=:userId',
      { id: Number(req.params.id), userId: req.session.userId });
    const file = result.rows[0];
    if (!file) return res.status(404).json({ error: 'File not found.' });
    if (!fs.existsSync(file.FILE_PATH)) {
      return res.status(404).json({ error: 'This saved file is missing from server storage. Please upload it again.' });
    }

    const mimeType = getPreviewMimeType(file.MIME_TYPE, file.ORIGINAL_NAME);
    if (!mimeType) {
      return res.status(415).json({ error: 'Preview is available for PDF, JPG, PNG, GIF, WebP, and AVIF files. Download this file to open it.' });
    }

    res.setHeader('Content-Type', mimeType);
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.sendFile(file.FILE_PATH);
  } catch (error) { handleError(res, error, 'Could not preview file.'); }
});

// FILE HANDLING - DELETE: remove this user's metadata; unlink only files inside uploads/.
app.delete('/api/files/:id', requireLogin, async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ error: 'Invalid file ID.' });

    const result = await run('SELECT FILE_PATH FROM USER_FILES WHERE FILE_ID=:id AND USER_ID=:userId',
      { id, userId: req.session.userId });
    const file = result.rows[0];
    if (!file) return res.status(404).json({ error: 'File not found.' });

    const filePath = path.resolve(file.FILE_PATH);
    const relativePath = path.relative(uploadDirectory, filePath);
    const isInsideUploadDirectory = relativePath && relativePath !== '..'
      && !relativePath.startsWith(`..${path.sep}`) && !path.isAbsolute(relativePath);

    await run('DELETE FROM USER_FILES WHERE FILE_ID=:id AND USER_ID=:userId',
      { id, userId: req.session.userId });
    if (isInsideUploadDirectory) {
      try {
        await fs.promises.unlink(filePath);
      } catch (error) {
        if (error.code !== 'ENOENT') console.error('Could not remove the stored file:', error.message);
      }
    }

    res.json({ message: 'Document deleted.' });
  } catch (error) { handleError(res, error, 'Could not delete file.'); }
});

// EXTERNAL API - OCR.space: send the selected file bytes to OCR.space and return extracted text.
// OCR uses memoryUpload because bytes are sent to OCR.space rather than saved as a local document.
app.post('/api/ocr', requireLogin, memoryUpload.single('document'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Choose an image or PDF to scan.' });
    if (!process.env.OCR_SPACE_API_KEY || process.env.OCR_SPACE_API_KEY === 'helloworld') {
      return res.status(503).json({ error: 'Add your OCR_SPACE_API_KEY in .env to use OCR.space.' });
    }
    const form = new FormData();
    form.append('file', req.file.buffer, { filename: path.basename(req.file.originalname), contentType: req.file.mimetype });
    form.append('language', 'eng');
    form.append('isOverlayRequired', 'false');
    const response = await axios.post('https://api.ocr.space/parse/image', form, {
      headers: { ...form.getHeaders(), apikey: process.env.OCR_SPACE_API_KEY }, timeout: 60000
    });
    if (response.data.IsErroredOnProcessing) {
      const details = Array.isArray(response.data.ErrorMessage)
        ? response.data.ErrorMessage.join(' ')
        : String(response.data.ErrorMessage || 'The provider could not process this file.');
      return res.status(422).json({ error: `OCR.space could not process this file: ${details}` });
    }
    const parsed = response.data.ParsedResults || [];
    res.json({ text: parsed.map(item => item.ParsedText || '').join('\n').trim(), error: response.data.ErrorMessage || null });
  } catch (error) {
    const status = error.response?.status;
    if (status === 403) {
      return res.status(502).json({
        error: 'OCR.space rejected the request (403). Check that OCR_SPACE_API_KEY in .env is your active personal key, then save .env and restart the server. Do not use the example “helloworld” key.'
      });
    }
    if (status === 429) {
      return res.status(502).json({ error: 'OCR.space rate limit reached. Wait a while, then try again.' });
    }
    if (status) {
      return res.status(502).json({ error: `OCR.space returned HTTP ${status}. Check the OCR.space key and service, then try again.` });
    }
    handleError(res, error, 'Could not connect to OCR.space. Check your internet connection and try again.');
  }
});

// EXTERNAL API - Open Food Facts: search products by name or barcode.
app.get('/api/food/search', requireLogin, async (req, res) => {
  try {
    const term = String(req.query.q || '').trim();
    if (!term) return res.status(400).json({ error: 'Enter a food or barcode to search.' });
    const barcode = term.replace(/[\s-]/g, '');
    if (/^\d{8,14}$/.test(barcode)) {
      const response = await axios.get(`https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(barcode)}.json`, {
        headers: { 'User-Agent': 'ExpiryAlert/1.0 (product expiry tracker)' }, timeout: 15000
      });
      const item = response.data.status === 1 ? response.data.product : null;
      return res.json({ products: item ? [{
        name: item.product_name || item.product_name_en || 'Unnamed product',
        brand: item.brands || '', category: item.categories || '', barcode: item.code || barcode,
      }] : [] });
    }
    const response = await axios.get('https://world.openfoodfacts.org/cgi/search.pl', {
      params: { search_terms: term, search_simple: 1, action: 'process', json: 1, page_size: 8 },
      headers: { 'User-Agent': 'ExpiryAlert/1.0 (product expiry tracker)' }, timeout: 15000
    });
    res.json({ products: (response.data.products || []).map(item => ({
      name: item.product_name || item.product_name_en || 'Unnamed product',
      brand: item.brands || '', category: item.categories || '', barcode: item.code || '',
    })) });
  } catch (error) { handleError(res, error, 'OpenFoodFacts search failed.'); }
});

// EXTERNAL API - Brevo: send due reminder emails and log successful sends in Oracle.
app.post('/api/reminders/email', requireLogin, async (req, res) => {
  try {
    const brevoApiKey = String(process.env.BREVO_API_KEY || '').trim();
    const hasBrevoKey = brevoApiKey && !brevoApiKey.startsWith('replace-with-');

    if (!hasBrevoKey) {
      return res.status(503).json({
        error: 'Email is not configured. Add BREVO_API_KEY to your private .env file, then restart the server.'
      });
    }

    if (!process.env.MAIL_FROM) {
      return res.status(503).json({
        error: 'Set MAIL_FROM to a sender address verified in your Brevo account, then restart the server.'
      });
    }

    const userResult = await run('SELECT EMAIL, FULL_NAME FROM USERS WHERE USER_ID=:userId', { userId: req.session.userId });
    const user = userResult.rows[0];
    const due = await run(
      `SELECT P.PRODUCT_ID, P.PRODUCT_NAME, P.EXPIRY_DATE AS TARGET_DATE, 'EXPIRY' AS TYPE
       FROM PRODUCTS P WHERE P.USER_ID=:userId AND P.EXPIRY_DATE BETWEEN TRUNC(SYSDATE) AND TRUNC(SYSDATE)+30
       UNION ALL
       SELECT P.PRODUCT_ID, P.PRODUCT_NAME, W.WARRANTY_END AS TARGET_DATE, 'WARRANTY' AS TYPE
       FROM PRODUCTS P JOIN WARRANTIES W ON W.PRODUCT_ID=P.PRODUCT_ID
       WHERE P.USER_ID=:userId AND W.WARRANTY_END BETWEEN TRUNC(SYSDATE) AND TRUNC(SYSDATE)+30`,
      { userId: req.session.userId });
    let sent = 0;
    for (const item of due.rows) {
      const target = new Date(item.TARGET_DATE);
      const targetText = `${target.getFullYear()}-${String(target.getMonth() + 1).padStart(2, '0')}-${String(target.getDate()).padStart(2, '0')}`;
      const key = `${req.session.userId}-${item.PRODUCT_ID}-${item.TYPE}-${targetText}`;
      const alreadySent = await run('SELECT LOG_ID FROM EMAIL_NOTIFICATION_LOG WHERE NOTIFICATION_KEY=:key', { key });
      if (alreadySent.rows.length) continue;

      const subject = `${item.TYPE === 'EXPIRY' ? 'Expiry' : 'Warranty'} reminder: ${item.PRODUCT_NAME}`;
      const emailText = `Hello ${user.FULL_NAME},\n\n${item.PRODUCT_NAME} ${item.TYPE.toLowerCase()} date is ${targetText}.\n\nExpiryAlert`;

      await axios.post('https://api.brevo.com/v3/smtp/email', {
        sender: {
          name: 'ExpiryAlert',
          email: process.env.MAIL_FROM
        },
        to: [{
          email: user.EMAIL,
          name: user.FULL_NAME
        }],
        subject,
        textContent: emailText
      }, {
        headers: {
          accept: 'application/json',
          'api-key': brevoApiKey,
          'content-type': 'application/json'
        },
        timeout: 15000
      });

      await run(`INSERT INTO EMAIL_NOTIFICATION_LOG (USER_ID, PRODUCT_ID, NOTIFICATION_TYPE, TARGET_DATE, DAYS_BEFORE, NOTIFICATION_KEY)
        VALUES (:userId, :productId, :type, :targetDate, :daysBefore, :key)`,
        { userId: req.session.userId, productId: item.PRODUCT_ID, type: item.TYPE, targetDate: target,
          daysBefore: Math.ceil((target - new Date()) / 86400000), key });
      sent += 1;
    }
    res.json({ message: `${sent} reminder email(s) sent.`, sent });
  } catch (error) { handleError(res, error, 'Email reminders could not be sent.'); }
});

app.use((error, _req, res, _next) => {
  if (error instanceof multer.MulterError) return res.status(400).json({ error: error.code === 'LIMIT_FILE_SIZE' ? 'Maximum file size is 10 MB.' : error.message });
  console.error('Unhandled server error:', error);
  res.status(500).json({ error: 'Unexpected server error.' });
});

app.listen(port, () => console.log(`ExpiryAlert running at http://localhost:${port}`));

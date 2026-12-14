# ExpiryAlert

ExpiryAlert tracks products, expiry dates, warranties, reminders and receipts. The website uses plain HTML/CSS/JavaScript; Express serves the pages and API; Oracle stores application data.

## 1. Configure Oracle

Start Oracle Database 26ai Free and make sure service `FREEPDB1` is available. In PowerShell, connect as the `EXPIRYALERT` schema user:

```powershell
sqlplus EXPIRYALERT@127.0.0.1:1521/FREEPDB1
```

Enter that Oracle user's password when SQL*Plus prompts. At the `SQL>` prompt, run the schema script from the project folder:

```sql
@D:\ExpiryAlert\ExpiryAlert-project\database\schema.sql
```

The script creates the six tables and indexes. If those tables already exist, do not run it blindly: check the existing table definitions first with `DESC USERS`, `DESC PRODUCTS`, `DESC WARRANTIES`, `DESC REMINDERS`, `DESC USER_FILES`, and `DESC EMAIL_NOTIFICATION_LOG`.

## 2. Configure secrets

Keep your real `.env` file private. If you need to create it, copy `.env.example` to `.env`, then set `ORACLE_PASSWORD` and a long random `SESSION_SECRET`. For OCR, add your OCR.space key. The key is sent only from the server to OCR.space and is never embedded in the browser code.

The website registration password is new and chosen by the website user. `ORACLE_PASSWORD` is the existing Oracle database password for the `EXPIRYALERT` schema account. These are two different passwords.

Documents are saved on the server in the local `uploads` folder, and each file's metadata is stored in Oracle. OCR is a separate feature that sends the selected document to OCR.space for text extraction.

For Brevo email reminders, set `BREVO_API_KEY` and `MAIL_FROM` in `.env`. `MAIL_FROM` must be a sender address verified in Brevo. The API key stays on the server; the email route sends transactional messages through Brevo's `POST /v3/smtp/email` API. Email reminders cover expiry and warranty dates within 30 days. Successfully sent messages are recorded so the same product/date notification is not sent twice.

## 3. Install and run

```powershell
cd D:\ExpiryAlert\ExpiryAlert-project
npm install
npm start
```

Open [http://localhost:3000](http://localhost:3000). Create an account, then add products. Test the Oracle connection at [http://localhost:3000/api/health](http://localhost:3000/api/health) (the endpoint returns JSON).

To list the Oracle tables and show row counts without entering the password in SQL*Plus, run `node database/check-db.js` from the project folder. It reads the same private `.env` settings as the app.

To connect in SQL*Plus on Windows, first set `TNS_ADMIN` in the same Command Prompt window so SQL*Plus uses the project's password-authentication settings:

```cmd
set TNS_ADMIN=D:\ExpiryAlert\ExpiryAlert-project\database\sqlplus-net
sqlplus EXPIRYALERT@127.0.0.1:1521/FREEPDB1
```

At the password prompt, enter the value of `ORACLE_PASSWORD` from the private `.env` file. After the `SQL>` prompt appears, run `SELECT table_name FROM user_tables ORDER BY table_name;`. This project-scoped `sqlnet.ora` avoids the Oracle client's Windows NTS setting for this terminal only.

## Troubleshooting

- If the page says **Cannot reach the ExpiryAlert server** or **Failed to fetch**, start the backend with `npm start` and keep that terminal open. Use the `localhost:3000` page served by this app, not VS Code Live Server.
- `ORA-01017` means Oracle rejected `ORACLE_USER` or `ORACLE_PASSWORD`. Set the real password for the Oracle `EXPIRYALERT` user in your private `.env`, save, stop the server with Ctrl+C, and run `npm start` again. Do not use the new website registration password here.
- `ORA-00942` means Oracle cannot find a required table. Check that the app connects as `EXPIRYALERT`; inspect tables with `DESC USERS` and `DESC PRODUCTS`. Run `database/schema.sql` only for a new, empty schema.
- `ORA-00904` means a column name in the existing database differs from the project query. Compare the table using SQL*Plus `DESC` and review the exact Oracle error printed in the server terminal.

## Routes

- `POST /api/register`, `POST /api/login`, `POST /api/logout`, `GET /api/me`
- `GET/POST /api/products`, `PUT/DELETE /api/products/:id`
- `GET /api/dashboard`, `PUT /api/reminders/:id/read`, `POST /api/reminders/email`
- `POST /api/files/upload`, `GET /api/files`, `GET /api/files/:id/view`, `GET /api/files/:id/download`, `DELETE /api/files/:id`
- `POST /api/ocr`
- `GET /api/food/search`, `GET /api/health`

Uploads are limited to 10 MB. The local upload and OCR pickers show the selected filename and preview supported images before submission. Files are written to the generated `uploads` folder and their metadata is kept in Oracle. Supported image and PDF files can be previewed from the saved documents list; deleting a document removes its Oracle record and local file. Oracle uses its built-in Thin driver mode, so a separate Oracle client library is not needed by Node.js.

## Viva quick notes (Hinglish)

- **Node.js:** JavaScript ko browser ke bahar, server par chalata hai. Is project ka `server.js` Node par chalta hai.
- **Express.js:** Node ka web framework hai. Routes jaise `/api/products` browser requests receive karte hain aur JSON response dete hain.
- **API:** Frontend aur backend ke beech request/response ka rasta. `app.js` `fetch()` se API call karta hai.
- **CRUD:** Create, Read, Update, Delete. Product ke liye POST, GET, PUT aur DELETE routes ye chaar operations karte hain.
- **Oracle Database:** Application ke users, products aur reminders ka relational data store karta hai. `database/db.js` connection banata hai aur SQL run karta hai.
- **SQL*Plus:** Oracle ka command-line tool hai. Isse schema SQL chalate aur `DESC PRODUCTS` jaise commands se table dekhte hain.
- **bcrypt:** Password ko one-way hash banata hai. Register par `bcrypt.hash()` save karta hai; login par `bcrypt.compare()` check karta hai.
- **Session:** Login ke baad server browser ko session cookie deta hai. Protected routes `requireLogin` se user ID check karte hain.
- **OCR:** Image/PDF se machine-readable text nikalna. Browser file bhejta hai, backend OCR.space ko bhejta hai, aur extracted text wapas UI mein dikhta hai.
- **File handling:** Browser se chunna frontend ka local JavaScript step hai. `multer` server par file rakhta hai. OCR file ko padhta hai aur local storage se alag hai.
- **Email / external APIs:** Open Food Facts product search deta hai; OCR.space text extraction deta hai; Brevo API expiry aur warranty emails bhejti hai.

## Important functions

- `getConnection()` in `database/db.js`: `.env` Oracle values se database connection kholta hai; connection object deta hai; `run()` ise use karta hai.
- `run(sql, binds, options)` in `database/db.js`: SQL aur bind values Oracle ko bhejta hai, result deta hai, aur connection close karta hai. Bind variables SQL injection se bachate hain.
- `requireLogin(req, res, next)` in `server.js`: session mein user ID check karta hai; logged-in request ko aage jaane deta hai, warna HTTP 401 deta hai.
- `addDateReminders(userId, productId, expiryDate, type)` in `server.js`: date se 30, 7, 1 aur 0 din pehle Oracle reminder rows banata hai; product save/update ke baad call hota hai.
- `submitAccountForm(...)` in `public/js/auth.js`: login/register form values API ko bhejta hai; success par dashboard kholta hai aur failure message dikhata hai.
- `api(url, options)` in `public/js/app.js`: common `fetch()` helper hai; JSON response padhta hai aur session expire hone par login page kholta hai.
- `loadProducts()` and `loadDashboard()` in `public/js/app.js`: Oracle-backed API se products, counts aur reminders laate hain; page par render karte hain.
- `saveProduct(event)` in `public/js/app.js`: modal fields ko JSON bana kar POST ya PUT bhejta hai; successful save ke baad dashboard data reload hota hai.
- `renderProductTable()` in `public/js/app.js`: search/filter input ke hisaab se browser mein loaded products dikhata hai; filter values frontend par hain, stored data Oracle se aata hai.
- `setupFileForm()` in `public/js/app.js`: local upload, OCR aur file download buttons ko backend routes se jodta hai.
- Product delete route in `server.js`: ownership verify karta hai, phir reminders, email logs aur warranty rows delete karke product delete karta hai. Existing Oracle foreign keys cascade nahi karti, isliye child rows pehle remove karna zaroori hai.

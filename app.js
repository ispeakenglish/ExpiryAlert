// Shared browser state: data fetched from the server and the current toast timer.
const state = { products: [], reminders: [], user: null, toastTimer: null };
// Short DOM helper: $('#productName') is the same as document.querySelector('#productName').
const $ = selector => document.querySelector(selector);
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, character => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[character]));

// FRONTEND API HELPER: send requests to Express and turn server errors into readable messages.
async function api(url, options = {}) {
  const response = await fetch(url, options);
  const result = response.headers.get('content-type')?.includes('application/json') ? await response.json() : {};
  if (response.status === 401) { window.location.href = '/login.html'; throw new Error('Please log in.'); }
  if (!response.ok) throw new Error(result.error || 'The request failed.');
  return result;
}

function showToast(message, isError = false) {
  const toast = $('#toast');
  toast.textContent = message;
  toast.classList.toggle('error', isError);
  toast.classList.add('show');
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => toast.classList.remove('show'), 3200);
}

function formatDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

function dateInputValue(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function canPreviewFile(file) {
  const mimeType = String(file.MIME_TYPE || '').toLowerCase();
  const supportedTypes = ['application/pdf', 'image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif'];
  const supportedExtensions = /\.(pdf|jpe?g|png|gif|webp|avif)$/i;
  return supportedTypes.includes(mimeType) || supportedExtensions.test(file.ORIGINAL_NAME || '');
}

function expiryState(value) {
  if (!value) return { text: 'No date', className: '' };
  const date = new Date(value);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  date.setHours(0, 0, 0, 0);
  const days = Math.ceil((date - today) / 86400000);
  if (days < 0) return { text: 'Expired', className: 'expired' };
  if (days <= 30) return { text: days === 0 ? 'Today' : `${days} days left`, className: 'soon' };
  return { text: 'On track', className: '' };
}

function switchView(viewName) {
  // Toggle the visible page section and matching sidebar button using CSS classes.
  document.querySelectorAll('.view').forEach(view => view.classList.toggle('active-view', view.id === `view-${viewName}`));
  document.querySelectorAll('.nav-item').forEach(button => button.classList.toggle('active', button.dataset.view === viewName));
  const labels = { dashboard: 'Overview', inventory: 'My products', reminders: 'Reminders', documents: 'Documents' };
  $('#pageCrumb').textContent = labels[viewName] || 'Overview';
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function renderDashboardProducts() {
  const list = $('#dashboardProducts');
  const products = state.products.slice(0, 5);
  $('#dashboardEmpty').classList.toggle('hidden', products.length > 0);
  list.innerHTML = products.map(product => {
    const status = expiryState(product.EXPIRY_DATE);
    return `<div class="product-row"><div class="product-name-cell"><span class="product-icon">▤</span><div><strong>${escapeHtml(product.PRODUCT_NAME)}</strong><span>${escapeHtml(product.CATEGORY || 'Uncategorised')}</span></div></div><div class="date-cell"><span class="small-label">EXPIRES</span><strong>${formatDate(product.EXPIRY_DATE)}</strong></div><div class="expiry-status ${status.className}"><i></i>${status.text}</div><button class="row-action" data-edit="${product.PRODUCT_ID}" aria-label="Edit ${escapeHtml(product.PRODUCT_NAME)}">···</button></div>`;
  }).join('');
  list.querySelectorAll('[data-edit]').forEach(button => button.addEventListener('click', () => openProductForm(Number(button.dataset.edit))));
}

function renderProductTable() {
  // Search and filters are applied to products already loaded into browser state.
  const search = $('#productSearch').value.trim().toLowerCase();
  const category = $('#categoryFilter').value;
  const expiryFilter = $('#expiryFilter').value;
  const filtered = state.products.filter(product => {
    const matchesSearch = `${product.PRODUCT_NAME} ${product.CATEGORY || ''}`.toLowerCase().includes(search);
    const matchesCategory = !category || product.CATEGORY === category;
    const status = expiryState(product.EXPIRY_DATE);
    const matchesExpiry = expiryFilter === 'all' || (expiryFilter === 'soon' && status.className === 'soon') ||
      (expiryFilter === 'expired' && status.className === 'expired') || (expiryFilter === 'none' && !product.EXPIRY_DATE);
    return matchesSearch && matchesCategory && matchesExpiry;
  });
  $('#productResultCount').textContent = `${filtered.length} product${filtered.length === 1 ? '' : 's'}`;
  $('#inventoryEmpty').classList.toggle('hidden', filtered.length > 0);
  $('#productTable').innerHTML = filtered.map(product => {
    const status = expiryState(product.EXPIRY_DATE);
    return `<tr><td><div class="table-product"><span class="product-icon">▤</span><span><strong>${escapeHtml(product.PRODUCT_NAME)}</strong><small>${escapeHtml(product.DESCRIPTION || 'No notes added')}</small></span></div></td><td>${escapeHtml(product.CATEGORY || '—')}</td><td>${formatDate(product.PURCHASE_DATE)}</td><td><span class="expiry-status ${status.className}"><i></i>${status.text}</span><br><span>${formatDate(product.EXPIRY_DATE)}</span></td><td>${formatDate(product.WARRANTY_END)}</td><td>${escapeHtml(product.QUANTITY)}</td><td><button class="row-action" data-edit="${product.PRODUCT_ID}" aria-label="Edit">✎</button> <button class="row-action" data-delete="${product.PRODUCT_ID}" aria-label="Delete">×</button></td></tr>`;
  }).join('');
  $('#productTable').querySelectorAll('[data-edit]').forEach(button => button.addEventListener('click', () => openProductForm(Number(button.dataset.edit))));
  $('#productTable').querySelectorAll('[data-delete]').forEach(button => button.addEventListener('click', () => deleteProduct(Number(button.dataset.delete))));
}

function renderReminderItems(reminders, target, compact = false) {
  const list = $(target);
  const items = reminders.slice(0, compact ? 5 : 100);
  list.innerHTML = items.map(reminder => {
    const date = new Date(reminder.REMINDER_DATE);
    const day = Number.isNaN(date.getTime()) ? '—' : date.toLocaleDateString(undefined, { day: '2-digit' });
    const month = Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString(undefined, { month: 'short' });
    return `<div class="reminder-item"><div class="reminder-date"><b>${day}</b><span>${month}</span></div><div class="reminder-copy"><strong>${escapeHtml(reminder.PRODUCT_NAME)}</strong><span>${escapeHtml(reminder.REMINDER_TYPE)} reminder · ${formatDate(reminder.REMINDER_DATE)}</span></div></div>`;
  }).join('');
}

// PRODUCTS - READ (browser): fetch from /api/products and redraw the product views.
async function loadProducts() {
  const result = await api('/api/products');
  state.products = result.products;
  $('#navProductCount').textContent = state.products.length;
  renderDashboardProducts();
  renderProductTable();
}

async function loadDashboard() {
  // Fetch dashboard totals/reminders and update their HTML containers.
  const result = await api('/api/dashboard');
  const summary = result.summary || {};
  $('#statTotal').textContent = summary.TOTAL || 0;
  $('#statExpiring').textContent = summary.EXPIRING || 0;
  $('#statExpired').textContent = summary.EXPIRED || 0;
  state.reminders = result.reminders || [];
  $('#statReminders').textContent = state.reminders.length;
  $('#navReminderDot').style.display = state.reminders.length ? 'block' : 'none';
  renderReminderItems(state.reminders, '#dashboardReminders', true);
  renderReminderItems(state.reminders, '#allReminders');
  $('#reminderEmpty').classList.toggle('hidden', state.reminders.length > 0);
  $('#allRemindersEmpty').classList.toggle('hidden', state.reminders.length > 0);
}

async function refreshPageData() {
  try { await Promise.all([loadProducts(), loadDashboard()]); }
  catch (error) { if (!error.message.includes('Please log in')) showToast(error.message, true); }
}

function openProductForm(productId = null, food = null) {
  // No ID means a new product; an ID loads existing product values for editing.
  const product = state.products.find(item => Number(item.PRODUCT_ID) === productId);
  $('#productForm').reset();
  $('#productId').value = product ? product.PRODUCT_ID : '';
  $('#productDialogTitle').textContent = product ? 'Edit product' : 'Add a product';
  $('#productName').value = product?.PRODUCT_NAME || food?.name || '';
  $('#productCategory').value = product?.CATEGORY || food?.category || '';
  $('#productQuantity').value = product?.QUANTITY || 1;
  $('#purchaseDate').value = dateInputValue(product?.PURCHASE_DATE);
  $('#expiryDate').value = dateInputValue(product?.EXPIRY_DATE);
  $('#warrantyStart').value = dateInputValue(product?.WARRANTY_START);
  $('#warrantyEnd').value = dateInputValue(product?.WARRANTY_END);
  $('#productDescription').value = product?.DESCRIPTION || (food?.brand ? `Brand: ${food.brand}${food.barcode ? ` · Barcode: ${food.barcode}` : ''}` : '');
  $('#productDialog').showModal();
}

// PRODUCTS - CREATE/UPDATE (browser): POST creates; PUT edits an existing product.
async function saveProduct(event) {
  // Prevent a full page reload; choose POST for create or PUT for update.
  event.preventDefault();
  const id = $('#productId').value;
  const payload = {
    productName: $('#productName').value, category: $('#productCategory').value,
    quantity: $('#productQuantity').value, purchaseDate: $('#purchaseDate').value,
    expiryDate: $('#expiryDate').value, warrantyStart: $('#warrantyStart').value,
    warrantyEnd: $('#warrantyEnd').value, description: $('#productDescription').value
  };
  try {
    await api(id ? `/api/products/${id}` : '/api/products', {
      method: id ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
    });
    $('#productDialog').close();
    showToast(id ? 'Product updated.' : 'Product added to your collection.');
    await refreshPageData();
  } catch (error) { showToast(error.message, true); }
}

// PRODUCTS - DELETE (browser): call the matching DELETE route, then refresh the page.
async function deleteProduct(productId) {
  if (!window.confirm('Delete this product and its reminders?')) return;
  try {
    await api(`/api/products/${productId}`, { method: 'DELETE' });
    showToast('Product deleted.');
    await refreshPageData();
  } catch (error) { showToast(error.message, true); }
}

// FILES - READ (browser): display saved file metadata and connect View/Download/Delete.
async function loadFiles() {
  // Render file metadata from Oracle and attach actions to each generated row.
  const result = await api('/api/files');
  $('#fileList').innerHTML = result.files.map(file => {
    const previewable = canPreviewFile(file);
    const previewButton = previewable
      ? `<button data-preview="${file.FILE_ID}">View</button>`
      : '';

    return `<div class="file-row">
      <span class="product-icon">▧</span>
      <strong>${escapeHtml(file.ORIGINAL_NAME)}</strong>
      <small>${Math.round((file.FILE_SIZE || 0) / 1024)} KB</small>
      ${previewButton}
      <button data-download="${file.FILE_ID}">Download</button>
      <button class="file-delete-button" data-delete="${file.FILE_ID}">Delete</button>
    </div>`;
  }).join('');
  $('#filesEmpty').classList.toggle('hidden', result.files.length > 0);
  $('#fileList').querySelectorAll('[data-preview]').forEach(button => button.addEventListener('click', () => {
    window.open(`/api/files/${button.dataset.preview}/view`, '_blank', 'noopener');
  }));
  $('#fileList').querySelectorAll('[data-download]').forEach(button => button.addEventListener('click', () => {
    window.location.href = `/api/files/${button.dataset.download}/download`;
  }));
  $('#fileList').querySelectorAll('[data-delete]').forEach(button => button.addEventListener('click', async () => {
    const confirmed = window.confirm('Delete this saved document? This also removes its file from this server.');
    if (!confirmed) return;

    button.disabled = true;
    try {
      const result = await api(`/api/files/${button.dataset.delete}`, { method: 'DELETE' });
      showToast(result.message);
      await loadFiles();
    } catch (error) {
      button.disabled = false;
      showToast(error.message, true);
    }
  }));
}

// FILE PICKER PREVIEW: show the chosen file name and a local image thumbnail before upload.
function setupFilePickerPreview(inputId, previewId, thumbnailId, iconId, nameId) {
  const input = $(`#${inputId}`);
  const preview = $(`#${previewId}`);
  const thumbnail = $(`#${thumbnailId}`);
  const icon = $(`#${iconId}`);
  const fileName = $(`#${nameId}`);
  let previewUrl = null;

  function updatePreview() {
    const file = input.files[0];
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      previewUrl = null;
    }

    if (!file) {
      preview.classList.add('hidden');
      thumbnail.classList.add('hidden');
      thumbnail.removeAttribute('src');
      icon.classList.remove('hidden');
      fileName.textContent = '';
      return;
    }

    fileName.textContent = file.name;
    preview.classList.remove('hidden');

    const previewableImageTypes = ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif'];
    if (previewableImageTypes.includes(String(file.type).toLowerCase())) {
      previewUrl = URL.createObjectURL(file);
      thumbnail.src = previewUrl;
      thumbnail.classList.remove('hidden');
      icon.classList.add('hidden');
    } else {
      thumbnail.classList.add('hidden');
      thumbnail.removeAttribute('src');
      icon.classList.remove('hidden');
    }
  }

  input.addEventListener('change', updatePreview);
  return updatePreview;
}

// FILE HANDLING (browser): send files to local upload or OCR routes using FormData.
function setupFileForm() {
  const updateLocalFilePreview = setupFilePickerPreview(
    'localFileInput', 'localFilePreview', 'localFileThumbnail', 'localFileIcon', 'localFileName'
  );
  const updateOcrFilePreview = setupFilePickerPreview(
    'ocrFileInput', 'ocrFilePreview', 'ocrFileThumbnail', 'ocrFileIcon', 'ocrFileName'
  );

  $('#localFileForm').addEventListener('submit', async event => {
    event.preventDefault();
    const form = new FormData();
    if ($('#localFileInput').files[0]) form.append('document', $('#localFileInput').files[0]);
    try {
      const result = await api('/api/files/upload', { method: 'POST', body: form });
      showToast(result.message);
      event.target.reset();
      updateLocalFilePreview();
      await loadFiles();
    } catch (error) { showToast(error.message, true); }
  });
  $('#ocrForm').addEventListener('submit', async event => {
    event.preventDefault();
    const form = new FormData();
    if ($('#ocrFileInput').files[0]) form.append('document', $('#ocrFileInput').files[0]);
    try {
      const result = await api('/api/ocr', { method: 'POST', body: form });
      $('#ocrText').value = result.text || result.error || 'No text found in this file.';
      event.target.reset();
      updateOcrFilePreview();
      showToast('Document scan complete.');
    } catch (error) { showToast(error.message, true); }
  });
  $('#refreshFilesButton').addEventListener('click', () => loadFiles().catch(error => showToast(error.message, true)));
}

// BARCODE/FOOD LOOKUP: call our backend route, which then calls Open Food Facts.
async function searchFood(event) {
  event.preventDefault();
  const query = $('#foodSearchInput').value.trim();
  if (!query) return showToast('Enter a product name or barcode.', true);
  $('#foodResults').textContent = 'Searching Open Food Facts by name or barcode…';
  try {
    const result = await api(`/api/food/search?q=${encodeURIComponent(query)}`);
    $('#foodResults').innerHTML = result.products.map((food, index) => `<div class="food-result"><span><strong>${escapeHtml(food.name)}</strong>${food.brand ? ` · ${escapeHtml(food.brand)}` : ''}</span><button type="button" data-food="${index}">Use this</button></div>`).join('') || '<div class="empty-hint">No matching food products were found.</div>';
    $('#foodResults').querySelectorAll('[data-food]').forEach(button => button.addEventListener('click', () => openProductForm(null, result.products[Number(button.dataset.food)])));
  } catch (error) { $('#foodResults').textContent = error.message; }
}

async function sendEmailReminders() {
  const button = $('#emailReminderButton');
  button.disabled = true;
  try {
    const result = await api('/api/reminders/email', { method: 'POST' });
    showToast(result.message);
  } catch (error) { showToast(error.message, true); }
  finally { button.disabled = false; }
}

async function startApp() {
  // Check the login session first, then load the account, products, dashboard, and files.
  $('#todayLabel').textContent = new Date().toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
  try {
    const result = await api('/api/me');
    state.user = result.user;
    const name = result.user.FULL_NAME || 'there';
    $('#sidebarName').textContent = name;
    $('#sidebarEmail').textContent = result.user.EMAIL;
    $('#welcomeName').textContent = name.split(' ')[0];
    $('#userAvatar').textContent = name.charAt(0).toUpperCase();
    $('#topAvatar').textContent = name.charAt(0).toUpperCase();
    await refreshPageData();
    await loadFiles();
  } catch (error) { if (!error.message.includes('Please log in')) showToast(error.message, true); }
}

document.querySelectorAll('[data-view]').forEach(button => button.addEventListener('click', () => switchView(button.dataset.view)));
$('#topReminderButton').addEventListener('click', () => switchView('reminders'));
$('#logoutButton').addEventListener('click', async () => {
  try { await api('/api/logout', { method: 'POST' }); window.location.href = '/login.html'; }
  catch (error) { showToast(error.message, true); }
});
$('#addFirstButton').addEventListener('click', () => { switchView('inventory'); openProductForm(); });
$('#newProductButton').addEventListener('click', () => openProductForm());
$('#emptyAddButton').addEventListener('click', () => openProductForm());
$('#productForm').addEventListener('submit', saveProduct);
document.querySelectorAll('.close-dialog').forEach(button => button.addEventListener('click', () => $('#productDialog').close()));
['productSearch', 'categoryFilter', 'expiryFilter'].forEach(id => $(`#${id}`).addEventListener('input', renderProductTable));
$('#clearFilters').addEventListener('click', () => { $('#productSearch').value = ''; $('#categoryFilter').value = ''; $('#expiryFilter').value = 'all'; renderProductTable(); });
$('#foodSearchForm').addEventListener('submit', searchFood);
$('#emailReminderButton').addEventListener('click', sendEmailReminders);
setupFileForm();
startApp();

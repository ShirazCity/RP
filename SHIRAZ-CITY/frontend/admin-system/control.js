(() => {
  'use strict';

  const $ = (selector, root = document) => root.querySelector(selector);
  const app = $('#app');
  const view = $('#view');
  const notice = $('#notice');

  let currentPage = 'dashboard';
  let currentUser = null;
  let currentTicket = null;
  let ticketFilters = { status: '', q: '' };
  let logsState = { page: 1, limit: 30, q: '', action: '', actor: '', entity: '', from: '', to: '', archived: false, logs: [] };
  let busy = false;

  const pageNames = {
    dashboard: ['داشبورد', 'نمای کلی مدیریت سایت', 'dashboard.view'],
    accounts: ['مدیریت حساب‌ها', 'مشاهده و مدیریت حساب‌های بازیکنان', 'players.view'],
    tickets: ['تیکت‌ها', 'پاسخ‌گویی و پیگیری درخواست بازیکنان', 'tickets.view_all'],
    admins: ['مدیریت ادمین‌ها', 'مدیریت مدیران، رتبه‌ها و دسترسی‌ها', 'owner'],
    team: ['تیم مدیریت سایت', 'ویرایش اعضایی که در صفحه اصلی نمایش داده می‌شوند', 'owner'],
    announcements: ['اطلاعیه‌ها', 'مدیریت اطلاعیه‌های منتشرشده در سایت', 'announcements.manage'],
    logs: ['گزارش فعالیت‌ها', 'تاریخچه عملیات ثبت‌شده در سامانه', 'audit.view']
  };

  const permissionNames = {
    'dashboard.view': 'مشاهده داشبورد',
    'players.view': 'مشاهده بازیکنان',
    'players.manage': 'مدیریت بازیکنان',
    'admins.view': 'مشاهده مدیران',
    'admins.manage': 'مدیریت مدیران',
    'announcements.manage': 'مدیریت اطلاعیه‌ها',
    'tickets.view_all': 'مشاهده همه تیکت‌ها',
    'tickets.reply': 'پاسخ به تیکت‌ها',
    'tickets.manage': 'مدیریت وضعیت و ارجاع تیکت‌ها',
    'audit.view': 'مشاهده گزارش فعالیت‌ها',
    'settings.manage': 'مدیریت تنظیمات',
    'database.view': 'مشاهده ساختار پایگاه داده'
  };

  const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[ch]);

  const faNum = value => Number(value || 0).toLocaleString('fa-IR');
  const date = value => {
    if (!value) return '—';
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? '—' :
      new Intl.DateTimeFormat('fa-IR', {
        year: 'numeric', month: 'long', day: 'numeric',
        hour: '2-digit', minute: '2-digit'
      }).format(d);
  };

  const statusText = value => ({
    active: 'فعال', suspended: 'معلق', blocked: 'مسدود',
    open: 'باز', in_progress: 'در حال بررسی', answered: 'پاسخ داده شده',
    closed: 'بسته', published: 'منتشرشده', draft: 'پیش‌نویس'
  })[value] || value || '—';

  const priorityText = value => ({
    low: 'کم', normal: 'عادی', high: 'زیاد', urgent: 'فوری'
  })[value] || 'عادی';

  const statusClass = value => ({
    active: 'success', published: 'success', open: 'info',
    in_progress: 'warning', answered: 'success',
    suspended: 'warning', blocked: 'danger', closed: 'muted',
    draft: 'muted'
  })[value] || 'muted';

  function hasPermission(code) {
    if (!currentUser) return false;
    if (currentUser.role === 'owner') return true;
    return Array.isArray(currentUser.permissions) &&
      currentUser.permissions.includes(code);
  }

  function canOpen(page) {
    const required = pageNames[page]?.[2];
    return required === 'owner' ? currentUser?.role === 'owner' :
      hasPermission(required);
  }

  function showNotice(message, error = false) {
    if (!notice) return;
    notice.textContent = message;
    notice.classList.toggle('error', error);
    notice.hidden = false;
  }

  function renderTable(headers, rows, empty = 'اطلاعاتی برای نمایش وجود ندارد.') {
    if (!rows.length) return `<div class="empty-state">${esc(empty)}</div>`;
    return `<div class="table-wrap"><table><thead><tr>${headers.map(x => `<th>${esc(x)}</th>`).join('')}</tr></thead><tbody>${rows.map(row => `<tr>${row.map(x => `<td>${x}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  }

  function button(label, action, id, extra = '') {
    return `<button type="button" class="btn ${extra}" data-action="${esc(action)}" data-id="${esc(id)}">${esc(label)}</button>`;
  }

  function pill(value) {
    return `<span class="state-pill ${statusClass(value)}">${esc(statusText(value))}</span>`;
  }

  async function api(url, options = {}) {
    const response = await fetch(url, {
      credentials: 'same-origin',
      ...options,
      headers: { Accept: 'application/json', ...(options.headers || {}) }
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || data.message || 'خطا در ارتباط با سرور');
    return data;
  }

  async function mutate(url, method, body = {}) {
    const csrf = await api('/api/csrf');
    return api(url, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': csrf.csrfToken
      },
      body: JSON.stringify(body)
    });
  }

  function setLoading(message = 'در حال بارگذاری...') {
    view.innerHTML = `<div class="loading">${esc(message)}</div>`;
  }

  function renderNav() {
    document.querySelectorAll('.nav-item').forEach(item => {
      const page = item.dataset.page;
      const allowed = canOpen(page);
      item.hidden = !allowed;
      item.classList.toggle('active', page === currentPage);
    });
  }

  function requirePermissionPage(page) {
    if (canOpen(page)) return true;
    view.innerHTML = `<div class="panel-card"><div class="empty-state">شما مجوز مشاهده این بخش را ندارید.</div></div>`;
    return false;
  }

  async function renderPage(page) {
    if (!pageNames[page] || !canOpen(page)) {
      showNotice('برای مشاهده این بخش دسترسی کافی ندارید.', true);
      return;
    }
    currentPage = page;
    currentTicket = null;
    $('#pageTitle').textContent = pageNames[page][0];
    $('#pageSubtitle').textContent = pageNames[page][1];
    renderNav();
    if (notice) notice.hidden = true;
    setLoading();
    try {
      if (page === 'dashboard') await loadDashboard();
      else if (page === 'accounts') await loadAccounts();
      else if (page === 'tickets') await loadTickets();
      else if (page === 'admins') await loadAdmins();
      else if (page === 'team') await loadSiteTeam();
      else if (page === 'announcements') await loadAnnouncements();
      else if (page === 'logs') await loadLogs();
    } catch (error) {
      view.innerHTML = `<div class="panel-card"><div class="empty-state">${esc(error.message)}</div><button class="btn" data-action="retry">تلاش دوباره</button></div>`;
    }
  }

  async function loadDashboard() {
    const data = await api('/api/admin/stats');
    const s = data.stats || {};
    const stats = [
      ['کل بازیکنان', s.players],
      ['بازیکنان فعال', s.active_players],
      ['تعداد ادمین‌ها', s.admins],
      ['تیکت‌های باز', s.open_tickets],
      ['تیکت‌های بسته', s.closed_tickets],
      ['اطلاعیه‌ها', s.announcements]
    ];
    view.innerHTML = `
      <div class="stats-grid">${stats.map(([label, value]) => `<article class="stat-card"><small>${esc(label)}</small><strong>${faNum(value)}</strong></article>`).join('')}</div>
      <section class="panel-card"><h3>مرکز مدیریت SHIRAZ CITY</h3><p class="muted-text">مدیریت حساب‌ها، پشتیبانی، اطلاعیه‌ها و فعالیت‌های سایت از این بخش انجام می‌شود.</p></section>
      <section class="panel-card"><h3>آخرین فعالیت‌ها</h3>${renderTable(['کاربر', 'عملیات', 'بخش', 'تاریخ'], (data.recent || []).map(x => [esc(x.username || 'سیستم'), esc(x.action), esc(x.entity_type || '—'), esc(date(x.created_at))]))}</section>
      <section class="panel-card"><h3>فعالیت هفت روز اخیر</h3>${renderTable(['روز', 'تعداد فعالیت'], (data.activity || []).map(x => [esc(x.day), faNum(x.count)]))}</section>`;
  }

  async function loadAccounts(query = '') {
    if (!requirePermissionPage('accounts')) return;
    const data = await api('/api/admin/players?q=' + encodeURIComponent(query));
    const players = data.players || [];
    const canManage = hasPermission('players.manage');
    view.innerHTML = `
      <section class="panel-card">
        <div class="section-toolbar"><div><h3>حساب‌های بازیکنان</h3><p class="muted-text">${faNum(players.length)} حساب در این فهرست</p></div>${canManage ? '<button class="btn primary" data-action="new-player">+ ایجاد حساب</button>' : ''}</div>
        <form class="toolbar-form" data-form="player-search"><input class="form-control" name="q" value="${esc(query)}" placeholder="جست‌وجو با نام کاربری یا نام بازیکن"><button class="btn" type="submit">جست‌وجو</button><button class="btn secondary" type="button" data-action="clear-search">پاک‌کردن</button></form>
        ${renderTable(['شناسه', 'نام کاربری', 'نام نمایشی', 'شناسه بازی', 'وضعیت', 'آخرین ورود', 'عملیات'], players.map(p => [
          esc(p.id), esc(p.username), esc(p.display_name), esc(p.player_id || '—'),
          pill(p.status), esc(date(p.last_login_at)),
          `<div class="table-actions">${button('جزئیات','player-detail',p.id)}${canManage ? button('ویرایش','player-edit',p.id) : ''}</div>`
        ]), 'بازیکنی با این مشخصات پیدا نشد.')}
      </section>
      <div id="playerEditor"></div>`;
  }

  function playerForm(player = {}) {
    const editing = Boolean(player.id);
    return `<section class="panel-card" id="playerFormCard">
      <div class="section-toolbar"><h3>${editing ? 'ویرایش حساب بازیکن' : 'ایجاد حساب بازیکن'}</h3><button class="btn secondary" data-action="close-editor">بستن</button></div>
      <form data-form="player-save" data-id="${esc(player.id || '')}" class="data-form">
        ${editing ? '' : `<label>نام کاربری<input class="form-control" name="username" minlength="8" maxlength="32" pattern="[A-Za-z0-9_.-]+" required></label>`}
        <label>نام نمایشی<input class="form-control" name="display_name" value="${esc(player.display_name || '')}" minlength="2" maxlength="80" required></label>
        <label>ایمیل<input class="form-control" name="email" type="email" maxlength="254" value="${esc(player.email || '')}"></label>
        <label>شناسه بازیکن در بازی<input class="form-control" name="player_id" maxlength="64" value="${esc(player.player_id || '')}"></label>
        <label>وضعیت حساب<select class="form-control" name="status"><option value="active" ${player.status === 'active' || !editing ? 'selected' : ''}>فعال</option><option value="suspended" ${player.status === 'suspended' ? 'selected' : ''}>معلق</option><option value="blocked" ${player.status === 'blocked' ? 'selected' : ''}>مسدود</option></select></label>
        ${editing ? '' : `<label>رمز عبور اولیه<input class="form-control" name="password" type="password" minlength="8" maxlength="72" autocomplete="new-password" required></label><label>تکرار رمز عبور<input class="form-control" name="confirm_password" type="password" minlength="8" maxlength="72" autocomplete="new-password" required></label>`}
        <button class="btn primary" type="submit">${editing ? 'ذخیره تغییرات' : 'ایجاد حساب'}</button>
      </form></section>`;
  }

  async function showPlayer(id, edit = false) {
    const data = await api('/api/admin/players/' + encodeURIComponent(id));
    const p = data.player;
    const canManage = hasPermission('players.manage');
    view.innerHTML = `
      <section class="panel-card"><div class="section-toolbar"><h3>جزئیات بازیکن: ${esc(p.display_name)}</h3><div class="table-actions">${button('بازگشت','back-accounts','')}${canManage ? button('ویرایش حساب','player-edit',p.id) : ''}${canManage ? button('تغییر رمز','player-reset',p.id) : ''}${canManage ? button('حذف حساب','player-delete',p.id,'danger') : ''}</div></div>
      <div class="detail-grid"><div><small>شناسه</small><strong>${esc(p.id)}</strong></div><div><small>نام کاربری</small><strong>${esc(p.username)}</strong></div><div><small>ایمیل</small><strong>${esc(p.email || '—')}</strong></div><div><small>شناسه بازی</small><strong>${esc(p.player_id || '—')}</strong></div><div><small>وضعیت</small>${pill(p.status)}</div><div><small>تاریخ ثبت</small><strong>${esc(date(p.created_at))}</strong></div><div><small>آخرین ورود</small><strong>${esc(date(p.last_login_at))}</strong></div></div>
      ${edit && canManage ? playerForm(p) : ''}
      </section>
      <section class="panel-card"><h3>تیکت‌های بازیکن</h3>${renderTable(['کد پیگیری','عنوان','وضعیت','اولویت','آخرین تغییر'],(data.tickets || []).map(t => [esc(t.public_id),esc(t.title),pill(t.status),esc(priorityText(t.priority)),esc(date(t.updated_at))]))}</section>
      <section class="panel-card"><h3>فعالیت‌های ثبت‌شده</h3>${renderTable(['عملیات','تاریخ','جزئیات'],(data.activity || []).map(a => [esc(a.action),esc(date(a.created_at)),esc(JSON.stringify(a.details || {}))]))}</section>`;
  }

  async function loadAdmins() {
    if (currentUser?.role !== 'owner') return requirePermissionPage('admins');
    const data = await api('/api/admin/admins');
    const admins = data.admins || [];
    const permissions = data.permissions || [];
    view.innerHTML = `
      <section class="panel-card"><div class="section-toolbar"><div><h3>مدیریت مدیران</h3><p class="muted-text">این بخش فقط در دسترس Owner است.</p></div><button class="btn primary" data-action="new-admin">+ افزودن مدیر</button></div>
      ${renderTable(['شناسه','نام کاربری','نام نمایشی','رتبه','نقش','وضعیت','دسترسی‌ها','عملیات'],admins.map(a => [
        esc(a.id),esc(a.username),esc(a.display_name),esc(a.rank_title),a.role === 'owner' ? '<span class="state-pill info">Owner</span>' : 'Admin',
        pill(a.is_active && a.status === 'active' ? 'active' : 'suspended'),
        esc((a.permissions || []).length + ' مجوز'),
        a.role === 'owner' ? '<span class="muted-text">محافظت‌شده</span>' : `<div class="table-actions">${button('ویرایش','admin-edit',a.id)}${button('حذف دسترسی ادمین','admin-delete',a.id,'danger')}</div>`
      ]))}
      </section><div id="adminEditor"></div>`;
    const editor = $('#adminEditor');
    if (editor) editor.dataset.permissions = JSON.stringify(permissions);
  }

  function adminForm(admin = {}, permissions = []) {
    const editing = Boolean(admin.id);
    const selected = new Set(admin.permissions || []);
    return `<section class="panel-card" id="adminFormCard"><div class="section-toolbar"><h3>${editing ? 'ویرایش مدیر' : 'افزودن مدیر جدید'}</h3><button class="btn secondary" data-action="close-editor">بستن</button></div>
      <form data-form="admin-save" data-id="${esc(admin.id || '')}" class="data-form">
        ${editing ? '' : `<label>نام کاربری<input class="form-control" name="username" minlength="8" maxlength="32" pattern="[A-Za-z0-9_.-]+" required></label>`}
        <label>نام نمایشی<input class="form-control" name="display_name" value="${esc(admin.display_name || '')}" minlength="2" maxlength="80" required></label>
        <label>عنوان رتبه<input class="form-control" name="rank_title" value="${esc(admin.rank_title || '')}" minlength="2" maxlength="80" required></label>
        ${editing ? '' : '<label>رمز عبور اولیه<input class="form-control" name="password" type="password" minlength="8" maxlength="72" required autocomplete="new-password"></label><label>تکرار رمز عبور<input class="form-control" name="confirm_password" type="password" minlength="8" maxlength="72" required autocomplete="new-password"></label>'}
        ${editing ? `<label class="check-line"><input type="checkbox" name="is_active" ${admin.is_active ? 'checked' : ''}> حساب مدیریتی فعال باشد</label>` : ''}
        <fieldset class="permission-fieldset"><legend>سطح دسترسی</legend><div class="permission-grid">${permissions.map(p => `<label class="check-line"><input type="checkbox" name="permissions" value="${esc(p.code)}" ${selected.has(p.code) ? 'checked' : ''}><span>${esc(permissionNames[p.code] || p.description || p.code)}</span></label>`).join('')}</div></fieldset>
        <button class="btn primary" type="submit">${editing ? 'ذخیره مدیر' : 'ایجاد مدیر'}</button>
      </form></section>`;
  }

  async function loadSiteTeam() {
    if (currentUser?.role !== 'owner') return requirePermissionPage('team');
    const data = await api('/api/admin/site-managers');
    const managers = data.managers || [];
    view.innerHTML = `
      <section class="panel-card team-management-card">
        <div class="section-toolbar"><div><h3><img class="inline-brand-logo" src="/admin-system/shiraz-city-logo.jpg" alt=""> مدیریت اعضای نمایش‌داده‌شده در سایت</h3><p class="muted-text">عنوان رتبه و نام هر فرد در بخش «مدیریت شهر» صفحه اصلی نمایش داده می‌شود.</p></div><button class="btn primary" data-action="team-new">+ افزودن عضو</button></div>
        ${renderTable(['ترتیب','عنوان رتبه','نام نمایشی','وضعیت','عملیات'], managers.map(m => [faNum(m.sort_order),esc(m.rank_title),esc(m.display_name),pill(m.is_active?'active':'suspended'),`<div class="table-actions">${button('ویرایش','team-edit',m.id)}${button('حذف','team-delete',m.id,'danger')}</div>`]))}
      </section><div id="teamEditor"></div>`;
  }

  function siteManagerForm(item = {}) {
    const editing = Boolean(item.id);
    return `<section class="panel-card" id="teamFormCard"><div class="section-toolbar"><h3>${editing?'ویرایش عضو تیم':'افزودن عضو جدید'}</h3><button class="btn secondary" data-action="close-editor">بستن</button></div>
      <form data-form="team-save" data-id="${esc(item.id||'')}" class="data-form">
        <label>عنوان رتبه<input class="form-control" name="rank_title" minlength="2" maxlength="80" value="${esc(item.rank_title||'')}" placeholder="مثلاً GENERAL MANAGER" required></label>
        <label>نام نمایشی<input class="form-control" name="display_name" minlength="2" maxlength="80" value="${esc(item.display_name||'')}" placeholder="نامی که در صفحه اصلی دیده می‌شود" required></label>
        <label>ترتیب نمایش<input class="form-control" name="sort_order" type="number" min="0" max="999" value="${esc(item.sort_order??0)}" required></label>
        ${editing?`<label class="check-line"><input type="checkbox" name="is_active" ${item.is_active?'checked':''}> در صفحه اصلی نمایش داده شود</label>`:''}
        <button class="btn primary" type="submit">${editing?'ذخیره تغییرات':'افزودن به تیم مدیریت'}</button>
      </form></section>`;
  }

  async function loadAnnouncements() {
    if (!requirePermissionPage('announcements')) return;
    const data = await api('/api/admin/announcements');
    const items = data.announcements || [];
    view.innerHTML = `
      <section class="panel-card"><div class="section-toolbar"><div><h3>اطلاعیه‌های سایت</h3><p class="muted-text">.</p></div><button class="btn primary" data-action="new-announcement">+ اطلاعیه جدید</button></div>
      ${renderTable(['عنوان','وضعیت','تاریخ انتشار','آخرین ویرایش','عملیات'],items.map(a => [esc(a.title),pill(a.status),esc(date(a.published_at)),esc(date(a.updated_at)),`<div class="table-actions">${button('ویرایش','announcement-edit',a.id)}${button('حذف','announcement-delete',a.id,'danger')}</div>`]))}
      </section><div id="announcementEditor"></div>`;
  }

  function announcementForm(item = {}) {
    return `<section class="panel-card" id="announcementFormCard"><div class="section-toolbar"><h3>${item.id ? 'ویرایش اطلاعیه' : 'ایجاد اطلاعیه'}</h3><button class="btn secondary" data-action="close-editor">بستن</button></div>
      <form data-form="announcement-save" data-id="${esc(item.id || '')}" class="data-form">
        <label>عنوان اطلاعیه<input class="form-control" name="title" minlength="3" maxlength="120" value="${esc(item.title || '')}" required></label>
        <label>متن اطلاعیه<textarea class="form-control" name="body" minlength="3" maxlength="10000" rows="7" required>${esc(item.body || '')}</textarea></label>
        <label>وضعیت انتشار<select class="form-control" name="status"><option value="draft" ${item.status === 'draft' ? 'selected' : ''}>پیش‌نویس</option><option value="published" ${item.status === 'published' || !item.id ? 'selected' : ''}>انتشار در سایت</option></select></label>
        <button class="btn primary" type="submit">ذخیره اطلاعیه</button>
      </form></section>`;
  }

  async function loadLogs() {
    if (!requirePermissionPage('logs')) return;
    const data = await api('/api/admin/audit');
    logsState.logs = data.logs || [];
    const sum = data.summary || {};
    const rows = logsState.logs.map(l => [
      esc(l.id), esc(l.username || 'سیستم'), `<strong>${esc(l.action)}</strong>`, esc(l.entity_type || '—'), esc(l.entity_id || '—'),
      `<span class="state-pill ${l.severity==='warning'?'warning':l.severity==='notice'?'info':'muted'}">${esc(l.severity || 'info')}</span>`,
      `<details class="audit-details"><summary>مشاهده جزئیات</summary><pre>${esc(JSON.stringify({details:l.details||{},ip:l.ip_address,user_agent:l.user_agent,method:l.request_method,path:l.request_path}, null, 2))}</pre></details>`,
      esc(date(l.created_at))
    ]);
    view.innerHTML = `
      <section class="audit-summary-grid">
        <div class="audit-stat"><small>تمام گزارش‌ها</small><strong>${faNum(sum.total)}</strong></div>
        <div class="audit-stat"><small>فعالیت ۲۴ ساعت اخیر</small><strong>${faNum(sum.last_24h)}</strong></div>
        <div class="audit-stat"><small>ورود ناموفق ثبت‌شده</small><strong>${faNum(sum.failed_logins)}</strong></div>
      </section>
      <section class="panel-card audit-panel">
        <div class="section-toolbar"><div><h3>گزارش فعالیت‌های سامانه</h3><p class="muted-text">آخرین ${faNum(logsState.logs.length)} گزارش ثبت‌شده نمایش داده می‌شود.</p></div>
          <div class="table-actions"><button class="btn secondary" data-action="audit-export">خروجی CSV</button>${currentUser?.role === 'owner' ? '<button class="btn danger" data-action="audit-delete-all">پاک‌کردن تمام گزارش‌ها</button>' : ''}</div>
        </div>
        ${renderTable(['شناسه','کاربر','عملیات','بخش','شناسه مورد','شدت','جزئیات','زمان'],rows,'هنوز گزارشی ثبت نشده است.')}
        <p class="muted-text audit-note">پاک‌سازی دائمی فقط در اختیار Owner است. برای حفظ ردپای امنیتی، رویداد پاک‌سازی به‌عنوان یک گزارش جدید باقی می‌ماند.</p>
      </section>`;
  }

  async function loadTickets(filters = ticketFilters) {
    if (!requirePermissionPage('tickets')) return;
    currentTicket = null;
    ticketFilters = { ...filters };
    const params = new URLSearchParams();
    if (filters.status) params.set('status', filters.status);
    if (filters.q) params.set('q', filters.q);
    const data = await api('/api/admin/tickets?' + params.toString());
    const tickets = data.tickets || [];
    view.innerHTML = `<section class="panel-card">
      <div class="section-toolbar"><div><h3>مدیریت تیکت‌ها</h3><p class="muted-text">${faNum(tickets.length)} تیکت در نتیجه جست‌وجو</p></div></div>
      <form class="ticket-admin-filters" data-form="ticket-search"><input class="form-control" name="q" value="${esc(filters.q)}" placeholder="جست‌وجو با کد، عنوان یا نام کاربری"><select class="form-control" name="status"><option value="">همه وضعیت‌ها</option>${['open','in_progress','answered','closed'].map(x => `<option value="${x}" ${filters.status === x ? 'selected' : ''}>${statusText(x)}</option>`).join('')}</select><button class="btn" type="submit">اعمال فیلتر</button></form>
      ${tickets.length ? `<div class="ticket-admin-list">${tickets.map(t => `<article class="ticket-admin-item"><div class="ticket-admin-main"><div><strong>${esc(t.title)}</strong><small>${esc(t.username)} · ${esc(t.public_id)}</small></div>${pill(t.status)}</div><div class="ticket-admin-meta"><span>اولویت: ${priorityText(t.priority)}</span><span>${faNum(t.message_count)} پیام</span><span>${date(t.updated_at)}</span></div><div class="ticket-admin-actions">${button('مشاهده مکالمه','ticket-open',t.public_id)}</div></article>`).join('')}</div>` : '<div class="empty-state">تیکتی با این مشخصات پیدا نشد.</div>'}
      </section>`;
  }

  async function openTicket(publicId) {
    const data = await api('/api/admin/tickets/' + encodeURIComponent(publicId));
    currentTicket = data.ticket;
    await renderTicket(data.ticket, data.messages || []);
  }

  async function renderTicket(ticket, messages) {
    let assignees = [];
    if (hasPermission('tickets.manage')) {
      const a = await api('/api/admin/assignees');
      assignees = a.admins || [];
    }
    const canReply = hasPermission('tickets.reply') && ticket.status !== 'closed';
    const canManage = hasPermission('tickets.manage');
    view.innerHTML = `<section class="panel-card">
      <div class="ticket-detail-top"><div><h3>${esc(ticket.title)}</h3><p>کد پیگیری: ${esc(ticket.public_id)}</p></div>${pill(ticket.status)}</div>
      <div class="ticket-admin-information"><div><small>نام کاربری</small><strong>${esc(ticket.username)}</strong></div><div><small>نام بازیکن</small><strong>${esc(ticket.display_name)}</strong></div><div><small>دسته‌بندی</small><strong>${esc(ticket.category)}</strong></div><div><small>تاریخ ثبت</small><strong>${esc(date(ticket.created_at))}</strong></div></div>
      <div class="ticket-conversation-admin"><div class="conversation-title"><h3>مکالمه تیکت</h3><span>${faNum(messages.length)} پیام</span></div>${messages.length ? messages.map(m => `<article class="admin-chat-message ${m.mine ? 'mine' : 'player'}"><div class="admin-chat-header"><strong>${esc(m.display_name || 'کاربر')}</strong><small>${esc(date(m.created_at))}</small></div><p>${esc(m.body)}</p></article>`).join('') : '<div class="empty-state">پیامی ثبت نشده است.</div>'}</div>
      ${canReply ? `<form class="admin-reply-form" data-form="ticket-reply"><label>پاسخ به بازیکن<textarea class="form-control" name="body" maxlength="5000" rows="4" required></textarea></label><button class="btn primary" type="submit">ارسال پاسخ</button></form>` : `<div class="empty-state">${ticket.status === 'closed' ? 'این تیکت بسته شده است.' : 'مجوز پاسخ‌گویی ندارید.'}</div>`}
      ${canManage ? `<div class="ticket-management"><h3>مدیریت تیکت</h3><form data-form="ticket-update" class="data-form"><label>وضعیت<select class="form-control" name="status">${['open','in_progress','answered','closed'].map(x => `<option value="${x}" ${ticket.status === x ? 'selected' : ''}>${statusText(x)}</option>`).join('')}</select></label><label>اولویت<select class="form-control" name="priority">${['low','normal','high','urgent'].map(x => `<option value="${x}" ${ticket.priority === x ? 'selected' : ''}>${priorityText(x)}</option>`).join('')}</select></label><label>ارجاع به مدیر<select class="form-control" name="assigned_admin_id"><option value="">بدون مسئول</option>${assignees.map(a => `<option value="${esc(a.id)}" ${String(ticket.assigned_admin_id || '') === String(a.id) ? 'selected' : ''}>${esc(a.display_name)} - ${esc(a.rank_title)}</option>`).join('')}</select></label><button class="btn primary" type="submit">ذخیره تغییرات</button></form><div class="table-actions ticket-danger-actions">${button(ticket.status === 'closed' ? 'بازگشایی تیکت' : 'بستن تیکت','ticket-toggle',ticket.public_id)}${button('حذف دائمی تیکت و پیام‌ها','ticket-delete',ticket.public_id,'danger')}</div></div>` : ''}
      <div class="ticket-detail-footer">${button('بازگشت به فهرست','back-tickets','')}</div>
      </section>`;
    const conversation = $('.ticket-conversation-admin');
    if (conversation) conversation.scrollTop = conversation.scrollHeight;
  }

  async function handleSubmit(event) {
    const form = event.target.closest('form[data-form]');
    if (!form) return;
    event.preventDefault();
    if (busy) return;
    const type = form.dataset.form;
    const values = new FormData(form);
    const val = key => String(values.get(key) || '').trim();
    const id = form.dataset.id;

    try {
      busy = true;
      if (type === 'player-search') return await loadAccounts(val('q'));
      if (type === 'ticket-search') return await loadTickets({ q: val('q'), status: val('status') });

      if (type === 'player-save') {
        const body = { display_name: val('display_name'), email: val('email'), player_id: val('player_id'), status: val('status') };
        if (!id) { if (val('password') !== val('confirm_password')) throw new Error('تکرار رمز عبور مطابقت ندارد.'); if (val('password').length < 8) throw new Error('رمز عبور باید حداقل ۸ کاراکتر باشد.'); Object.assign(body, { username: val('username'), password: val('password') }); }
        if (id) await mutate('/api/admin/players/' + encodeURIComponent(id), 'PATCH', body);
        else await mutate('/api/admin/players', 'POST', body);
        showNotice(id ? 'اطلاعات بازیکن ذخیره شد.' : 'حساب بازیکن ایجاد شد.');
        return id ? await showPlayer(id) : await loadAccounts();
      }

      if (type === 'admin-save') {
        const perms = values.getAll('permissions').map(String);
        if (id) {
          const body = { display_name: val('display_name'), rank_title: val('rank_title'), is_active: values.has('is_active'), permissions: perms };
          await mutate('/api/admin/admins/' + encodeURIComponent(id), 'PATCH', body);
        } else {
          if (val('password') !== val('confirm_password')) throw new Error('تکرار رمز عبور مطابقت ندارد.');
          if (val('password').length < 8) throw new Error('رمز عبور باید حداقل ۸ کاراکتر باشد.');
          await mutate('/api/admin/admins', 'POST', { username: val('username'), password: val('password'), display_name: val('display_name'), rank_title: val('rank_title'), permissions: perms });
        }
        showNotice(id ? 'اطلاعات مدیر ذخیره شد.' : 'مدیر جدید ایجاد شد.');
        return await loadAdmins();
      }

      if (type === 'team-save') {
        const body = { rank_title: val('rank_title'), display_name: val('display_name'), sort_order: Number(val('sort_order')) || 0 };
        if (id) await mutate('/api/admin/site-managers/' + encodeURIComponent(id), 'PATCH', { ...body, is_active: values.has('is_active') });
        else await mutate('/api/admin/site-managers', 'POST', body);
        showNotice(id ? 'عضو تیم ویرایش شد.' : 'عضو جدید به تیم مدیریت اضافه شد.');
        return await loadSiteTeam();
      }

      if (type === 'announcement-save') {
        const body = { title: val('title'), body: val('body'), status: val('status') };
        if (id) await mutate('/api/admin/announcements/' + encodeURIComponent(id), 'PATCH', body);
        else await mutate('/api/admin/announcements', 'POST', body);
        showNotice('اطلاعیه ذخیره شد. وضعیت انتشار در سایت به‌روزرسانی شد.');
        return await loadAnnouncements();
      }

      if (type === 'ticket-reply') {
        if (!currentTicket) return;
        await mutate('/api/admin/tickets/' + encodeURIComponent(currentTicket.public_id) + '/messages', 'POST', { body: val('body') });
        showNotice('پاسخ برای بازیکن ارسال شد.');
        return await openTicket(currentTicket.public_id);
      }

      if (type === 'ticket-update') {
        if (!currentTicket) return;
        await mutate('/api/admin/tickets/' + encodeURIComponent(currentTicket.public_id), 'PATCH', {
          status: val('status'), priority: val('priority'), assigned_admin_id: val('assigned_admin_id') || null
        });
        showNotice('تغییرات تیکت ذخیره شد.');
        return await openTicket(currentTicket.public_id);
      }
    } catch (error) {
      showNotice(error.message, true);
    } finally {
      busy = false;
    }
  }

  async function handleClick(event) {
    const target = event.target.closest('[data-action]');
    if (!target) return;
    const action = target.dataset.action;
    const id = target.dataset.id;
    try {
      if (action === 'retry') return await renderPage(currentPage);
      if (action === 'clear-search') return await loadAccounts('');
      if (action === 'new-player') { $('#playerEditor').innerHTML = playerForm(); return; }
      if (action === 'close-editor') { target.closest('.panel-card')?.remove(); return; }
      if (action === 'player-detail') return await showPlayer(id);
      if (action === 'player-edit') return await showPlayer(id, true);
      if (action === 'back-accounts') return await loadAccounts();
      if (action === 'player-reset') {
        const password = prompt('رمز جدید را وارد کنید (حداقل ۸ کاراکتر):');
        if (password === null) return;
        if (password.length < 8 || password.length > 72) throw new Error('رمز باید بین ۸ تا ۷۲ کاراکتر باشد.');
        await mutate('/api/admin/players/' + encodeURIComponent(id) + '/reset-password', 'POST', { password });
        showNotice('رمز عبور بازیکن تغییر کرد و نشست‌های قبلی او باطل شدند.');
        return;
      }
      if (action === 'player-delete') {
        if (!confirm('حساب بازیکن و اطلاعات وابسته به آن حذف می‌شود. ادامه می‌دهید؟')) return;
        const typed = prompt('برای تأیید، نام کاربری بازیکن را وارد کنید:');
        const detail = await api('/api/admin/players/' + encodeURIComponent(id));
        if (typed !== detail.player.username) throw new Error('نام کاربری صحیح نبود؛ حساب حذف نشد.');
        await mutate('/api/admin/players/' + encodeURIComponent(id), 'DELETE', {});
        showNotice('حساب بازیکن حذف شد.');
        return await loadAccounts();
      }
      if (action === 'new-admin') {
        const data = await api('/api/admin/admins');
        $('#adminEditor').innerHTML = adminForm({}, data.permissions || []);
        return;
      }
      if (action === 'admin-edit') {
        const data = await api('/api/admin/admins');
        const admin = (data.admins || []).find(x => String(x.id) === String(id));
        if (!admin) throw new Error('مدیر پیدا نشد.');
        $('#adminEditor').innerHTML = adminForm(admin, data.permissions || []);
        return;
      }
      if (action === 'admin-delete') {
        if (!confirm('این عملیات فقط دسترسی مدیریتی را حذف می‌کند و حساب کاربری را نگه می‌دارد. ادامه می‌دهید؟')) return;
        await mutate('/api/admin/admins/' + encodeURIComponent(id), 'DELETE', {});
        showNotice('دسترسی مدیریتی حذف شد.');
        return await loadAdmins();
      }
      if (action === 'team-new') { $('#teamEditor').innerHTML = siteManagerForm(); return; }
      if (action === 'team-edit') {
        const data = await api('/api/admin/site-managers');
        const item = (data.managers || []).find(x => String(x.id) === String(id));
        if (!item) throw new Error('عضو تیم پیدا نشد.');
        $('#teamEditor').innerHTML = siteManagerForm(item); return;
      }
      if (action === 'team-delete') {
        if (!confirm('این عضو از بخش مدیریت صفحه اصلی حذف شود؟')) return;
        await mutate('/api/admin/site-managers/' + encodeURIComponent(id), 'DELETE', {});
        showNotice('عضو تیم از صفحه اصلی حذف شد.'); return await loadSiteTeam();
      }
      if (action === 'new-announcement') { $('#announcementEditor').innerHTML = announcementForm(); return; }
      if (action === 'announcement-edit') {
        const data = await api('/api/admin/announcements');
        const item = (data.announcements || []).find(x => String(x.id) === String(id));
        if (!item) throw new Error('اطلاعیه پیدا نشد.');
        $('#announcementEditor').innerHTML = announcementForm(item);
        return;
      }
      if (action === 'announcement-delete') {
        if (!confirm('این اطلاعیه حذف شود؟')) return;
        await mutate('/api/admin/announcements/' + encodeURIComponent(id), 'DELETE', {});
        showNotice('اطلاعیه حذف شد.');
        return await loadAnnouncements();
      }
      if (action === 'audit-delete-all') {
        if (currentUser?.role !== 'owner') throw new Error('این عملیات فقط در اختیار Owner است.');
        if (!confirm('هشدار جدی: تمام گزارش‌های فعلی برای همیشه حذف می‌شوند و قابل بازیابی نیستند. ادامه می‌دهید؟')) return;
        const typed = prompt('برای تأیید نهایی، عبارت DELETE ALL را دقیقاً وارد کنید:');
        if (typed !== 'DELETE ALL') throw new Error('عبارت تأیید صحیح نبود؛ هیچ گزارشی حذف نشد.');
        const result = await mutate('/api/admin/audit/all', 'DELETE', {});
        showNotice(result.message || 'پاک‌سازی گزارش‌ها انجام شد.');
        return await loadLogs();
      }
      if (action === 'audit-export') {
        const cols = ['id','username','action','entity_type','entity_id','severity','details','ip_address','user_agent','request_method','request_path','created_at'];
        const quote = value => '"' + String(value ?? '').replace(/"/g,'""') + '"';
        const csv = '\ufeff' + [cols.join(','), ...logsState.logs.map(l => [l.id,l.username||'سیستم',l.action,l.entity_type,l.entity_id,l.severity,JSON.stringify(l.details||{}),l.ip_address,l.user_agent,l.request_method,l.request_path,l.created_at].map(quote).join(','))].join('\r\n');
        const url = URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));
        const a = document.createElement('a'); a.href=url; a.download='shiraz-city-audit-page.csv'; a.click(); URL.revokeObjectURL(url);
        return;
      }
      if (action === 'ticket-open') {
        setLoading('در حال دریافت مکالمه...');
        try {
          return await openTicket(id);
        } catch (error) {
          view.innerHTML = `<div class="panel-card"><div class="empty-state">${esc(error.message)}</div><button class="btn" data-action="back-tickets">بازگشت به فهرست تیکت‌ها</button></div>`;
          throw error;
        }
      }
      if (action === 'back-tickets') return await loadTickets();
      if (action === 'ticket-toggle') {
        if (!currentTicket) return;
        const closing = currentTicket.status !== 'closed';
        if (!confirm(closing ? 'تیکت برای بازیکن و مدیر بسته شود؟' : 'تیکت دوباره باز شود؟')) return;
        await mutate('/api/admin/tickets/' + encodeURIComponent(id), 'PATCH', {
          status: closing ? 'closed' : 'open',
          priority: currentTicket.priority,
          assigned_admin_id: currentTicket.assigned_admin_id || null
        });
        showNotice(closing ? 'تیکت بسته شد.' : 'تیکت دوباره باز شد.');
        return await openTicket(id);
      }
      if (action === 'ticket-delete') {
        if (!currentTicket) return;
        if (!confirm('هشدار: تیکت و تمام پیام‌های آن برای همیشه حذف می‌شوند. ادامه می‌دهید؟')) return;
        const typed = prompt('برای تأیید حذف دائمی، کد تیکت را دقیقاً وارد کنید:\n' + id);
        if (typed !== id) throw new Error('کد تأیید صحیح نبود؛ تیکت حذف نشد.');
        await mutate('/api/admin/tickets/' + encodeURIComponent(id), 'DELETE', {});
        currentTicket = null;
        showNotice('تیکت و پیام‌های آن حذف شدند.');
        return await loadTickets();
      }
    } catch (error) {
      showNotice(error.message, true);
    }
  }

  async function init() {
    try {
      const me = await api('/api/auth/me');
      if (!me.user?.isAdmin) {
        window.location.replace('/admin-system/login.html');
        return;
      }
      currentUser = me.user;
      $('#adminName').textContent = currentUser.display_name || currentUser.username || 'مدیر';
      $('#adminRank').textContent = currentUser.rank_title || currentUser.role || 'Administrator';
      $('#avatar').textContent = (currentUser.username || 'A').charAt(0).toUpperCase();
      app.hidden = false;
      renderNav();
      const first = Object.keys(pageNames).find(canOpen);
      if (!first) {
        $('#pageTitle').textContent = 'دسترسی محدود';
        $('#pageSubtitle').textContent = 'برای حساب شما مجوزی در مرکز مدیریت تعریف نشده است.';
        view.innerHTML = '<div class="panel-card"><div class="empty-state">هیچ بخش مدیریتی برای حساب شما فعال نیست. با Owner سامانه تماس بگیرید.</div></div>';
        return;
      }
      await renderPage(first);
    } catch {
      window.location.replace('/admin-system/login.html');
    }
  }

  $('#navigation')?.addEventListener('click', event => {
    const item = event.target.closest('[data-page]');
    if (item && !item.hidden) renderPage(item.dataset.page);
  });
  view?.addEventListener('submit', handleSubmit);
  view?.addEventListener('click', handleClick);
  $('#refresh')?.addEventListener('click', () => renderPage(currentPage));
  $('#logout')?.addEventListener('click', async () => {
    if (!confirm('برای خروج از حساب مطمئن هستید؟')) return;
    try {
      await mutate('/api/auth/logout', 'POST', {});
      window.location.replace('/admin-system/login.html');
    } catch (error) {
      showNotice(error.message, true);
    }
  });

  init();
})();
